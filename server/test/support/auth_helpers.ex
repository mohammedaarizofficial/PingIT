defmodule PingitServerWeb.AuthHelpers do
  @moduledoc """
  Test helpers that build users, devices and sessions through the public contexts.
  """
  import Plug.Conn

  alias PingitServer.{Accounts, Devices}

  @password "correct horse battery staple"

  def password, do: @password

  def register_params(overrides \\ %{}) do
    n = System.unique_integer([:positive])

    Map.merge(
      %{
        "email" => "user#{n}@example.com",
        "password" => @password,
        "display_name" => "Test User",
        "timezone" => "Europe/Berlin",
        "locale" => "en"
      },
      overrides
    )
  end

  def device_params(overrides \\ %{}) do
    Map.merge(
      %{
        "id" => Ecto.UUID.generate(),
        "platform" => "ios",
        "app_version" => "1.0.0",
        "os_version" => "17.0",
        "model" => "iPhone"
      },
      overrides
    )
  end

  @doc "Registers and returns the user (looked up through authenticate)."
  def create_user(overrides \\ %{}) do
    params = register_params(overrides)
    {:ok, :accepted} = Accounts.register_user(params)
    {:ok, user} = Accounts.authenticate(params["email"], params["password"])
    user
  end

  @doc "Creates a user with a claimed device and a live session."
  def create_session(overrides \\ %{}) do
    user = create_user(overrides)
    session_for(user)
  end

  def session_for(user, device_overrides \\ %{}) do
    {:ok, device} = Devices.claim_for_user(user, device_params(device_overrides))
    {:ok, %{token: token, expires_at: expires_at}} = Accounts.issue_session(user, device)
    %{user: user, device: device, token: token, expires_at: expires_at}
  end

  def bearer(conn, token), do: put_req_header(conn, "authorization", "Bearer " <> token)

  @doc """
  The reminder device of a user, derived from the reminder ownership (M7b). Accepts a user struct
  or a user id. Always re-reads the database (forced preload), so it reflects the stored state.
  Returns the device id, or nil when no device is designated.
  """
  def reminder_device_id(%PingitServer.Accounts.User{} = user) do
    user
    |> PingitServer.Repo.preload(:reminder_device, force: true)
    |> Map.fetch!(:reminder_device)
    |> case do
      nil -> nil
      device -> device.id
    end
  end

  def reminder_device_id(user_id) when is_binary(user_id) do
    reminder_device_id(PingitServer.Repo.get!(PingitServer.Accounts.User, user_id))
  end
end
