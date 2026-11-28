defmodule PingitServerWeb.MeJSON do
  @moduledoc false

  alias PingitServerWeb.UserJSON

  def show(%{user: user}), do: %{user: UserJSON.data(user)}
end
