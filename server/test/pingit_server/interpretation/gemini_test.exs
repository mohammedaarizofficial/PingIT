defmodule PingitServer.Interpretation.GeminiTest do
  # The Gemini adapter against a stubbed HTTP layer (Req.Test). No request reaches Google, so
  # no key is needed and nothing is billed. The test environment sets a placeholder key.
  #
  # Not async: some tests change the global :gemini configuration.
  use ExUnit.Case, async: false

  alias PingitServer.Interpretation.Gemini

  @stub Gemini
  @request %{
    system: "system text",
    user: "{\"request_text\":\"Buy milk\"}",
    schema: %{"type" => "object"}
  }

  setup do
    original = Application.get_env(:pingit_server, :gemini)
    on_exit(fn -> Application.put_env(:pingit_server, :gemini, original) end)
    :ok
  end

  defp candidate_response(text, finish \\ "STOP") do
    %{
      "candidates" => [
        %{"content" => %{"parts" => [%{"text" => text}]}, "finishReason" => finish}
      ]
    }
  end

  defp object_text, do: Jason.encode!(%{"status" => "ready"})

  describe "successful call" do
    test "posts to the model endpoint with the key in a header, a JSON schema and no retries" do
      Req.Test.stub(@stub, fn conn ->
        assert conn.method == "POST"
        assert conn.request_path == "/v1beta/models/gemini-3.5-flash-lite:generateContent"

        assert ["test-key-not-a-real-credential"] ==
                 Plug.Conn.get_req_header(conn, "x-goog-api-key")

        assert [] == Plug.Conn.get_req_header(conn, "authorization")

        {:ok, raw, conn} = Plug.Conn.read_body(conn)
        body = Jason.decode!(raw)

        assert body["systemInstruction"]["parts"] == [%{"text" => "system text"}]

        assert body["contents"] == [
                 %{"role" => "user", "parts" => [%{"text" => "{\"request_text\":\"Buy milk\"}"}]}
               ]

        assert body["generationConfig"]["responseMimeType"] == "application/json"
        assert body["generationConfig"]["responseJsonSchema"] == %{"type" => "object"}

        Req.Test.json(conn, candidate_response(object_text()))
      end)

      assert Gemini.interpret(@request) == {:ok, %{"status" => "ready"}}
    end
  end

  describe "malformed and blocked responses" do
    test "non-JSON body is malformed" do
      Req.Test.stub(@stub, fn conn -> Req.Test.text(conn, "<html>oops</html>") end)
      assert Gemini.interpret(@request) == {:error, :malformed}
    end

    test "JSON without candidates is malformed" do
      Req.Test.stub(@stub, fn conn ->
        Req.Test.json(conn, %{"promptFeedback" => %{"blockReason" => "SAFETY"}})
      end)

      assert Gemini.interpret(@request) == {:error, :malformed}
    end

    test "text that is not a JSON object is malformed" do
      Req.Test.stub(@stub, fn conn -> Req.Test.json(conn, candidate_response("not json")) end)
      assert Gemini.interpret(@request) == {:error, :malformed}

      Req.Test.stub(@stub, fn conn -> Req.Test.json(conn, candidate_response("[1, 2]")) end)
      assert Gemini.interpret(@request) == {:error, :malformed}
    end

    test "a finish reason other than STOP is not trusted" do
      for reason <- ["SAFETY", "MAX_TOKENS"] do
        Req.Test.stub(@stub, fn conn ->
          Req.Test.json(conn, candidate_response(object_text(), reason))
        end)

        assert Gemini.interpret(@request) == {:error, :malformed}
      end
    end
  end

  describe "HTTP and transport failures" do
    test "401 and 403 are authentication failures" do
      for status <- [401, 403] do
        Req.Test.stub(@stub, fn conn ->
          conn
          |> Plug.Conn.put_status(status)
          |> Req.Test.json(%{"error" => %{"message" => "secret detail"}})
        end)

        assert Gemini.interpret(@request) == {:error, :unauthorized}
      end
    end

    test "429 is a rate limit" do
      Req.Test.stub(@stub, fn conn -> conn |> Plug.Conn.put_status(429) |> Req.Test.json(%{}) end)
      assert Gemini.interpret(@request) == {:error, :rate_limited}
    end

    test "5xx and other statuses are provider errors" do
      Req.Test.stub(@stub, fn conn -> conn |> Plug.Conn.put_status(500) |> Req.Test.json(%{}) end)
      assert Gemini.interpret(@request) == {:error, :unavailable}

      Req.Test.stub(@stub, fn conn -> conn |> Plug.Conn.put_status(404) |> Req.Test.json(%{}) end)
      assert Gemini.interpret(@request) == {:error, :unavailable}
    end

    test "a receive timeout is a timeout" do
      Req.Test.stub(@stub, fn conn -> Req.Test.transport_error(conn, :timeout) end)
      assert Gemini.interpret(@request) == {:error, :timeout}
    end

    test "other transport errors are provider errors" do
      Req.Test.stub(@stub, fn conn -> Req.Test.transport_error(conn, :econnrefused) end)
      assert Gemini.interpret(@request) == {:error, :unavailable}
    end
  end

  describe "error mapping (one provider call, no retries)" do
    test "400 is invalid_request, not an outage" do
      Req.Test.stub(@stub, fn conn ->
        conn
        |> Plug.Conn.put_status(400)
        |> Req.Test.json(%{"error" => %{"status" => "INVALID_ARGUMENT"}})
      end)

      assert Gemini.interpret(@request) == {:error, :invalid_request}
    end

    test "503 UNAVAILABLE is unavailable, and is not retried" do
      counter = :counters.new(1, [])

      Req.Test.stub(@stub, fn conn ->
        :counters.add(counter, 1, 1)

        conn
        |> Plug.Conn.put_status(503)
        |> Req.Test.json(%{"error" => %{"status" => "UNAVAILABLE"}})
      end)

      assert Gemini.interpret(@request) == {:error, :unavailable}
      assert :counters.get(counter, 1) == 1
    end

    test "429 RESOURCE_EXHAUSTED is rate_limited, and is not retried" do
      counter = :counters.new(1, [])

      Req.Test.stub(@stub, fn conn ->
        :counters.add(counter, 1, 1)

        conn
        |> Plug.Conn.put_status(429)
        |> Req.Test.json(%{"error" => %{"status" => "RESOURCE_EXHAUSTED"}})
      end)

      assert Gemini.interpret(@request) == {:error, :rate_limited}
      assert :counters.get(counter, 1) == 1
    end

    test "a timeout is timeout, and is not retried" do
      counter = :counters.new(1, [])

      Req.Test.stub(@stub, fn conn ->
        :counters.add(counter, 1, 1)
        Req.Test.transport_error(conn, :timeout)
      end)

      assert Gemini.interpret(@request) == {:error, :timeout}
      assert :counters.get(counter, 1) == 1
    end

    test "401 and 403 are unauthorized and log diagnostics without the key or the body" do
      for status <- [401, 403] do
        log =
          ExUnit.CaptureLog.capture_log(fn ->
            Req.Test.stub(@stub, fn conn ->
              conn
              |> Plug.Conn.put_status(status)
              |> Req.Test.json(%{
                "error" => %{"status" => "PERMISSION_DENIED", "message" => "echoed text"}
              })
            end)

            assert Gemini.interpret(@request) == {:error, :unauthorized}
          end)

        assert log =~ "error=unauthorized"
        assert log =~ "http_status=#{status}"
        assert log =~ "google_status=PERMISSION_DENIED"
        refute log =~ "test-key-not-a-real-credential"
        refute log =~ "echoed text"
      end
    end

    test "a non-token Google status string is not logged" do
      log =
        ExUnit.CaptureLog.capture_log(fn ->
          Req.Test.stub(@stub, fn conn ->
            conn
            |> Plug.Conn.put_status(400)
            |> Req.Test.json(%{"error" => %{"status" => "free text with spaces"}})
          end)

          assert Gemini.interpret(@request) == {:error, :invalid_request}
        end)

      assert log =~ "google_status=none"
      refute log =~ "free text"
    end
  end

  describe "configuration" do
    test "without an API key nothing is sent and the call is refused" do
      Application.put_env(:pingit_server, :gemini, Keyword.put(original_gemini(), :api_key, nil))

      Req.Test.stub(@stub, fn _conn -> flunk("no request may be made without a key") end)
      assert Gemini.interpret(@request) == {:error, :not_configured}
    end

    test "an empty API key is treated as missing" do
      Application.put_env(:pingit_server, :gemini, Keyword.put(original_gemini(), :api_key, ""))
      assert Gemini.interpret(@request) == {:error, :not_configured}
    end

    test "the configured default model is gemini-3.5-flash-lite (config/config.exs)" do
      assert Keyword.get(original_gemini(), :model) == "gemini-3.5-flash-lite"
    end

    test "a model name that could alter the URL is refused" do
      Application.put_env(
        :pingit_server,
        :gemini,
        Keyword.put(original_gemini(), :model, "x/../../other")
      )

      Req.Test.stub(@stub, fn _conn -> flunk("no request may be made for an invalid model") end)
      assert Gemini.interpret(@request) == {:error, :not_configured}
    end

    test "the configured model is used in the path" do
      Application.put_env(
        :pingit_server,
        :gemini,
        Keyword.put(original_gemini(), :model, "gemini-test-model")
      )

      Req.Test.stub(@stub, fn conn ->
        assert conn.request_path == "/v1beta/models/gemini-test-model:generateContent"
        Req.Test.json(conn, candidate_response(object_text()))
      end)

      assert {:ok, _} = Gemini.interpret(@request)
    end
  end

  defp original_gemini, do: Application.get_env(:pingit_server, :gemini, [])
end
