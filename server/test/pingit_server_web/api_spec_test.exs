defmodule PingitServerWeb.ApiSpecTest do
  # Structure of the generated OpenAPI document, export drift and the dev-only docs routes.
  # Reads the committed export but never writes to it.
  use PingitServerWeb.ConnCase, async: true

  alias OpenApiSpex.Plug.{PutApiSpec, RenderSpec, SwaggerUI}
  alias PingitServerWeb.ApiSpec
  alias PingitServerWeb.ApiSpec.Export
  alias PingitServerWeb.Router

  @documented_paths [
    "/api/health",
    "/api/v1/auth/login",
    "/api/v1/auth/password/forgot",
    "/api/v1/auth/password/reset",
    "/api/v1/auth/register",
    "/api/v1/auth/session",
    "/api/v1/devices",
    "/api/v1/devices/{id}",
    "/api/v1/me",
    "/api/v1/me/reminder-device",
    "/api/v1/places/candidates",
    "/api/v1/reminders",
    "/api/v1/reminders/interpret",
    "/api/v1/reminders/{id}",
    "/api/v1/reminders/{id}/complete",
    "/api/v1/reminders/{id}/snooze",
    "/api/v1/sync"
  ]

  @stale "shared/openapi/openapi.json is out of date. Regenerate it with: mix openapi.export"

  setup_all do
    %{json: Jason.decode!(Export.render())}
  end

  describe "document structure" do
    test "is OpenAPI 3.0.3 with the PingIT info and one local server", %{json: json} do
      assert json["openapi"] == "3.0.3"
      assert json["info"]["title"] == "PingIT API"
      assert json["info"]["version"] == Mix.Project.config()[:version]
      assert [%{"url" => "http://localhost:4000"}] = json["servers"]
    end

    test "documents exactly the listed API paths and nothing else", %{json: json} do
      assert json["paths"] |> Map.keys() |> Enum.sort() == @documented_paths
    end

    test "documents the expected methods", %{json: json} do
      paths = json["paths"]
      assert Map.keys(paths["/api/health"]) == ["get"]
      assert Map.keys(paths["/api/v1/auth/register"]) == ["post"]
      assert Map.keys(paths["/api/v1/auth/login"]) == ["post"]
      assert Map.keys(paths["/api/v1/auth/session"]) == ["delete"]
      assert Map.keys(paths["/api/v1/auth/password/forgot"]) == ["post"]
      assert Map.keys(paths["/api/v1/auth/password/reset"]) == ["post"]
      assert Map.keys(paths["/api/v1/me"]) == ["get", "patch"]
      assert Map.keys(paths["/api/v1/me/reminder-device"]) == ["put"]
      assert Map.keys(paths["/api/v1/devices"]) == ["get"]
      assert Map.keys(paths["/api/v1/devices/{id}"]) == ["delete", "get", "put"]
      assert Map.keys(paths["/api/v1/places/candidates"]) == ["post"]
    end

    test "bearerAuth is required on every authenticated route", %{json: json} do
      scheme = json["components"]["securitySchemes"]["bearerAuth"]
      assert %{"scheme" => "bearer", "type" => "http"} = scheme

      paths = json["paths"]
      assert paths["/api/v1/auth/session"]["delete"]["security"] == [%{"bearerAuth" => []}]
      assert paths["/api/v1/me"]["get"]["security"] == [%{"bearerAuth" => []}]
      assert paths["/api/v1/me"]["patch"]["security"] == [%{"bearerAuth" => []}]
      assert paths["/api/v1/me/reminder-device"]["put"]["security"] == [%{"bearerAuth" => []}]
      assert paths["/api/v1/devices"]["get"]["security"] == [%{"bearerAuth" => []}]

      for method <- ["get", "put", "delete"] do
        assert paths["/api/v1/devices/{id}"][method]["security"] == [%{"bearerAuth" => []}]
      end

      assert paths["/api/health"]["get"]["security"] == []
      assert paths["/api/v1/auth/register"]["post"]["security"] == []
      assert paths["/api/v1/auth/login"]["post"]["security"] == []
    end

    test "X-Device-Id is documented on every device-checked route", %{json: json} do
      param = json["components"]["parameters"]["DeviceId"]
      assert %{"name" => "X-Device-Id", "in" => "header", "required" => true} = param
      assert param["schema"] == %{"type" => "string", "format" => "uuid"}

      paths = json["paths"]

      assert paths["/api/v1/me"]["get"]["parameters"] == [
               %{"$ref" => "#/components/parameters/DeviceId"}
             ]

      assert paths["/api/v1/me"]["patch"]["parameters"] == [
               %{"$ref" => "#/components/parameters/DeviceId"}
             ]

      assert paths["/api/v1/me/reminder-device"]["put"]["parameters"] == [
               %{"$ref" => "#/components/parameters/DeviceId"}
             ]

      assert paths["/api/v1/devices"]["get"]["parameters"] == [
               %{"$ref" => "#/components/parameters/DeviceId"}
             ]

      for method <- ["get", "put", "delete"] do
        assert [
                 %{"$ref" => "#/components/parameters/DeviceId"},
                 %{"name" => "id", "in" => "path"}
               ] =
                 paths["/api/v1/devices/{id}"][method]["parameters"]
      end

      for {path, method} <- [
            {"/api/health", "get"},
            {"/api/v1/auth/register", "post"},
            {"/api/v1/auth/login", "post"},
            {"/api/v1/auth/session", "delete"}
          ] do
        assert paths[path][method]["parameters"] in [nil, []]
      end
    end

    test "ErrorEnvelope enumerates all eight error codes", %{json: json} do
      code =
        json["components"]["schemas"]["ErrorEnvelope"]["properties"]["error"]["properties"][
          "code"
        ]

      expected =
        ~w(unauthorized not_found validation_failed conflict rate_limited service_unavailable bad_request internal_error)

      assert Enum.sort(code["enum"]) == Enum.sort(expected)
      assert Enum.sort(ApiSpec.error_codes()) == Enum.sort(expected)
    end

    test "429 and 503 are shared responses; 429 declares Retry-After, 503 does not", %{json: json} do
      responses = json["components"]["responses"]

      assert %{"Retry-After" => %{"required" => true, "schema" => schema}} =
               responses["RateLimited"]["headers"]

      assert schema == %{"type" => "integer", "minimum" => 1}
      refute Map.has_key?(responses["ServiceUnavailable"], "headers")

      for {path, method} <- [{"/api/v1/auth/register", "post"}, {"/api/v1/auth/login", "post"}] do
        op = json["paths"][path][method]["responses"]
        assert op["429"] == %{"$ref" => "#/components/responses/RateLimited"}
        assert op["503"] == %{"$ref" => "#/components/responses/ServiceUnavailable"}
      end
    end

    test "logout 204 has no body schema", %{json: json} do
      response = json["paths"]["/api/v1/auth/session"]["delete"]["responses"]["204"]
      refute Map.has_key?(response, "content")
    end

    test "the token example is fake and matches the documented format", %{json: json} do
      token = json["components"]["schemas"]["Session"]["properties"]["token"]
      assert token["example"] =~ ~r/\A#{token["pattern"]}\z/
      assert token["example"] =~ "placeholder"
    end

    test "User has exactly the six documented fields", %{json: json} do
      user = json["components"]["schemas"]["User"]

      assert user["properties"] |> Map.keys() |> Enum.sort() ==
               ~w(display_name email id locale reminder_device_id timezone)

      assert user["properties"]["reminder_device_id"]["nullable"] == true
    end
  end

  describe "export drift" do
    test "the committed shared/openapi/openapi.json matches the generated document" do
      assert Export.check() == :ok
    end

    test "export output is deterministic with a trailing newline" do
      assert Export.render() == Export.render()
      assert String.ends_with?(Export.render(), "}\n")
    end

    test "a mutated copy of the committed file is reported as stale" do
      {:ok, committed} = File.read(Export.path())
      mutated = String.replace(committed, "PingIT API", "PingIT API (edited)", global: false)
      refute mutated == committed

      assert Export.check(Export.render(), {:ok, mutated}) == {:error, @stale}
    end

    test "a missing committed file is reported as stale" do
      assert Export.check(Export.render(), {:error, :enoent}) == {:error, @stale}
    end

    test "CRLF line endings in the committed file do not count as drift" do
      crlf = String.replace(Export.render(), "\n", "\r\n")
      assert Export.check(Export.render(), {:ok, crlf}) == :ok
    end
  end

  describe "development-only docs routes" do
    defp router_has?(path), do: Enum.any?(Router.__routes__(), &(&1.path == path))

    test "routes exist only when dev_routes was enabled at compile time" do
      enabled? = Application.get_env(:pingit_server, :dev_routes) == true

      assert router_has?("/api/openapi") == enabled?
      assert router_has?("/api/docs") == enabled?
      assert router_has?("/dev/dashboard") == enabled?
    end

    test "dev_routes is enabled only in config/dev.exs" do
      config = Path.expand("config", File.cwd!())

      for file <- ~w(config.exs test.exs prod.exs runtime.exs) do
        refute File.read!(Path.join(config, file)) =~ "dev_routes", "#{file} sets dev_routes"
      end

      assert File.read!(Path.join(config, "dev.exs")) =~ "dev_routes: true"
    end

    test "in the test environment the docs routes are not reachable", %{conn: conn} do
      # Limit: this proves the guard for the test configuration (dev_routes unset). The dev
      # and prod configurations are covered by the config-file assertions above.
      refute Application.get_env(:pingit_server, :dev_routes)

      for path <- ["/api/openapi", "/api/docs", "/dev/dashboard"] do
        assert get(conn, path).status == 404
      end
    end

    test "the plugs behind the dev routes render the same document", %{conn: conn} do
      conn =
        conn
        |> PutApiSpec.call(PutApiSpec.init(module: ApiSpec))
        |> RenderSpec.call(RenderSpec.init([]))

      assert %{"openapi" => "3.0.3", "paths" => paths} = json_response(conn, 200)
      assert paths |> Map.keys() |> Enum.sort() == @documented_paths
    end

    test "the Swagger UI plug points at /api/openapi", %{conn: conn} do
      conn =
        conn
        |> PutApiSpec.call(PutApiSpec.init(module: ApiSpec))
        |> SwaggerUI.call(SwaggerUI.init(path: "/api/openapi"))

      assert conn.status == 200
      assert conn.resp_body =~ "/api/openapi"
    end
  end
end
