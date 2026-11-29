defmodule PingitServerWeb.Plugs.LoopbackOnlyTest do
  # M1-C6 LD1. The dev routes are absent in the test build (dev_routes is unset), so the
  # plug is exercised directly and the router wiring is asserted against the router source.
  use PingitServerWeb.ConnCase, async: true

  alias PingitServerWeb.Plugs.LoopbackOnly

  @dev_paths ["/dev/dashboard", "/dev/mailbox", "/api/docs", "/api/openapi"]

  defp run(path, remote_ip, headers \\ []) do
    conn = %{build_conn(:get, path) | remote_ip: remote_ip}
    conn = Enum.reduce(headers, conn, fn {k, v}, c -> put_req_header(c, k, v) end)
    LoopbackOnly.call(conn, LoopbackOnly.init([]))
  end

  describe "loopback peers" do
    for path <- @dev_paths, ip <- [{127, 0, 0, 1}, {127, 8, 9, 10}, {0, 0, 0, 0, 0, 0, 0, 1}] do
      test "#{path} is allowed from #{inspect(ip)}" do
        conn = run(unquote(path), unquote(Macro.escape(ip)))
        refute conn.halted
        assert conn.status == nil
      end
    end

    test "IPv4-mapped loopback is allowed" do
      refute run("/api/docs", {0, 0, 0, 0, 0, 0xFFFF, 0x7F00, 1}).halted
    end
  end

  describe "non-loopback peers" do
    for path <- @dev_paths,
        ip <- [
          {192, 168, 1, 10},
          {10, 0, 0, 5},
          {8, 8, 8, 8},
          {0, 0, 0, 0},
          {0, 0, 0, 0, 0, 0, 0, 2}
        ] do
      test "#{path} is rejected from #{inspect(ip)} with the generic 404 envelope" do
        conn = run(unquote(path), unquote(Macro.escape(ip)))
        assert conn.halted
        assert conn.status == 404

        assert Jason.decode!(conn.resp_body) == %{
                 "error" => %{
                   "code" => "not_found",
                   "message" => "The requested resource was not found.",
                   "details" => %{}
                 }
               }
      end
    end

    test "IPv4-mapped non-loopback and neighbouring ranges are rejected" do
      for ip <- [
            {0, 0, 0, 0, 0, 0xFFFF, 0xC0A8, 0x010A},
            {0, 0, 0, 0, 0, 0xFFFF, 0x7EFF, 1},
            {128, 0, 0, 1}
          ] do
        assert run("/api/docs", ip).halted
      end
    end

    test "forwarding headers are ignored in both directions" do
      spoof = [
        {"x-forwarded-for", "127.0.0.1"},
        {"forwarded", "for=127.0.0.1"},
        {"x-real-ip", "127.0.0.1"}
      ]

      assert run("/api/docs", {192, 168, 1, 10}, spoof).status == 404

      lying = [{"x-forwarded-for", "203.0.113.9"}]
      refute run("/api/docs", {127, 0, 0, 1}, lying).halted
    end

    test "a missing or malformed peer address is rejected" do
      assert run("/api/docs", nil).halted
      assert run("/api/docs", "127.0.0.1").halted
    end
  end

  describe "router wiring" do
    test "the plug source never reads request headers" do
      source =
        File.read!(Path.expand("lib/pingit_server_web/plugs/loopback_only.ex", File.cwd!()))

      refute source =~ "get_req_header"
      refute source =~ "req_headers"
    end

    test "both dev scopes pipe through the loopback pipeline before anything else" do
      router = File.read!(Path.expand("lib/pingit_server_web/router.ex", File.cwd!()))

      assert router =~ "pipe_through [:dev_loopback_only, :browser]"
      assert router =~ "pipe_through [:dev_loopback_only, :openapi]"
      assert router =~ "plug PingitServerWeb.Plugs.LoopbackOnly"
      # The four dev routes live inside the dev_routes compile-time guard.
      [_, guarded] =
        String.split(router, "if Application.compile_env(:pingit_server, :dev_routes) do")

      for route <- ~w(live_dashboard "/mailbox" "/openapi" "/docs"), do: assert(guarded =~ route)
    end

    test "API routes are not behind the loopback plug" do
      router = File.read!(Path.expand("lib/pingit_server_web/router.ex", File.cwd!()))

      [api_part, _] =
        String.split(router, "if Application.compile_env(:pingit_server, :dev_routes) do")

      refute api_part =~ "LoopbackOnly"
    end
  end
end
