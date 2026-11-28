defmodule PingitServerWeb.AuthJSON do
  @moduledoc false

  alias PingitServerWeb.UserJSON

  def register(_assigns), do: %{status: "accepted"}

  def login(%{session: session, user: user}) do
    %{token: session.token, expires_at: session.expires_at, user: UserJSON.data(user)}
  end
end
