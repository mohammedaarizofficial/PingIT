defmodule PingitServerWeb.HealthJSON do
  @moduledoc false

  def show(_assigns) do
    %{status: "ok", service: "PingIT"}
  end
end
