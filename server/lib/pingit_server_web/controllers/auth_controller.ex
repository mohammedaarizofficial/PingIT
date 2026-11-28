defmodule PingitServerWeb.AuthController do
  @moduledoc """
  Register, login and logout (module-1-authentication.md section 5).
  """
  use PingitServerWeb, :controller

  alias PingitServer.{Accounts, Devices}

  action_fallback PingitServerWeb.FallbackController

  def register(conn, params) do
    with {:ok, :accepted} <- Accounts.register_user(params) do
      conn
      |> put_status(:accepted)
      |> render(:register)
    end
  end

  # Credentials are checked first. The device is claimed only for an authenticated user,
  # and a foreign, revoked or other-platform device is never reassigned or reactivated.
  def login(conn, params) do
    with {:ok, email, password, device_attrs} <- login_params(params),
         {:ok, user} <- Accounts.authenticate(email, password),
         {:ok, device} <- Devices.claim_for_user(user, device_attrs),
         {:ok, session} <- Accounts.issue_session(user, device) do
      render(conn, :login, session: session, user: user)
    end
  end

  # Revokes only the presented token. The Authenticate plug has already verified it.
  def logout(conn, _params) do
    with {:ok, :revoked} <- Accounts.revoke_session(conn.assigns.bearer_token) do
      send_resp(conn, :no_content, "")
    end
  end

  defp login_params(%{"email" => email, "password" => password, "device" => device})
       when is_binary(email) and is_binary(password) and is_map(device) do
    {:ok, email, password, device}
  end

  defp login_params(params) do
    checks = [email: &is_binary/1, password: &is_binary/1, device: &is_map/1]

    changeset =
      Enum.reduce(checks, Ecto.Changeset.change({%{}, %{}}), fn {field, check}, acc ->
        if check.(Map.get(params, Atom.to_string(field))),
          do: acc,
          else: Ecto.Changeset.add_error(acc, field, "is required")
      end)

    {:error, changeset}
  end
end
