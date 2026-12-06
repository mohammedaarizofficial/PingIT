defmodule PingitServerWeb.AuthController do
  @moduledoc """
  Register, login, logout and password recovery (module-1-authentication.md section 5 and
  M1-F S4).
  """
  use PingitServerWeb, :controller

  alias PingitServer.Accounts
  alias PingitServer.Accounts.{Email, PasswordResetWorker}
  alias PingitServerWeb.Plugs.{Authenticate, RateLimit}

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
         {:ok, session} <- Accounts.login_session(user, device_attrs) do
      render(conn, :login, session: session, user: Accounts.with_reminder_device(user))
    end
  end

  # Ends only the presented token's session (approved recoverable logout). The route is outside the
  # Authenticate pipeline, so the bearer token is parsed here. Both `:revoked` and `:already_ended`
  # return 204. Every other outcome returns the generic 401, which reveals nothing about the token.
  def logout(conn, _params) do
    with {:ok, token} <- Authenticate.bearer_token(conn),
         {:ok, outcome} when outcome in [:revoked, :already_ended] <-
           Accounts.revoke_session(token) do
      send_resp(conn, :no_content, "")
    else
      _ -> Authenticate.unauthorized(conn)
    end
  end

  # Forgot password (M1-F S4). The order is fixed:
  #   1. validate the email (shape, normalization, format), so malformed requests return 422
  #      before any bucket is consumed or any lookup happens;
  #   2. apply the forgot IP and per-email limits (429 or 503 when the limiter is unavailable);
  #   3. return 503 when no mail provider is configured, before any lookup or enqueue;
  #   4. look up the account; an unknown account uses the nil-user job;
  #   5. enqueue through the worker (coalescing is success);
  #   6. respond 202 with the same body for every account.
  def forgot(conn, params) do
    with {:ok, email} <- forgot_email(params),
         {:ok, conn} <- RateLimit.consume(conn, :forgot, email),
         :ok <- mailer_ready(),
         {:ok, _outcome} <- PasswordResetWorker.enqueue(Accounts.find_user_id_by_email(email)) do
      conn
      |> put_status(:accepted)
      |> json(%{status: "accepted"})
    else
      {:halted, conn} -> conn
      other -> other
    end
  end

  # Reset password (M1-F S4). The IP limit is applied by the router pipeline. Only the token and
  # password keys are read; any other key, including a user identifier, is ignored. The S2
  # Accounts API performs every check and change, including the password-first order.
  def reset(conn, params) do
    with {:ok, _user} <-
           Accounts.reset_password(Map.get(params, "token"), Map.get(params, "password")) do
      send_resp(conn, :no_content, "")
    end
  end

  defp forgot_email(%{"email" => email}) when is_binary(email) do
    normalized = Email.normalize(email)

    if Email.valid?(normalized),
      do: {:ok, normalized},
      else: invalid_email("is invalid")
  end

  defp forgot_email(%{"email" => _not_a_string}), do: invalid_email("is invalid")
  defp forgot_email(_params), do: invalid_email("is required")

  defp invalid_email(message) do
    changeset =
      Ecto.Changeset.change({%{}, %{}})
      |> Ecto.Changeset.add_error(:email, message)

    {:error, changeset}
  end

  defp mailer_ready do
    if PingitServer.Mailer.configured?(), do: :ok, else: {:error, :mailer_unavailable}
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
