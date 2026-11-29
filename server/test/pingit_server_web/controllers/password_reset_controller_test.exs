defmodule PingitServerWeb.PasswordResetControllerTest do
  # M1-F S4: HTTP integration for forgot-password and reset-password.
  #
  # Each test uses its own client IP and its own email addresses, so limiter buckets cannot
  # leak between tests. Rate-limit tests override the limits and restore them on exit.
  use PingitServerWeb.ConnCase, async: false
  use Oban.Testing, repo: PingitServer.Repo

  import ExUnit.CaptureLog
  import Ecto.Query, only: [from: 2]

  alias PingitServer.Accounts
  alias PingitServer.Repo
  alias PingitServer.Accounts.{PasswordResetWorker, Token, User, UserToken}
  alias PingitServer.Devices
  alias PingitServer.Infra.RateLimiter
  alias PingitServer.Mailer
  alias PingitServerWeb.FallbackController

  @password "correct horse battery"
  @new_password "a brand new passphrase"
  @limiter_key RateLimiter

  setup do
    original_limits = Application.get_env(:pingit_server, @limiter_key)
    original_mailer = Application.get_env(:pingit_server, Mailer)

    on_exit(fn ->
      Application.put_env(:pingit_server, @limiter_key, original_limits)
      Application.put_env(:pingit_server, Mailer, original_mailer)
    end)

    %{original_limits: original_limits}
  end

  # A client IP unique to this test, so buckets are not shared.
  defp unique_conn(conn) do
    n = System.unique_integer([:positive])
    %{conn | remote_ip: {10, rem(n, 256), rem(div(n, 256), 256), rem(div(n, 65_536), 256)}}
  end

  defp put_limits(original, overrides) do
    Application.put_env(:pingit_server, @limiter_key, Keyword.merge(original, overrides))
  end

  defp unique_email(prefix), do: "#{prefix}-#{System.unique_integer([:positive])}@example.test"

  defp register!(email) do
    {:ok, :accepted} =
      Accounts.register_user(%{
        email: email,
        password: @password,
        display_name: "Reset Endpoint",
        timezone: "Etc/UTC",
        locale: "en"
      })

    Repo.get_by!(User, email: email)
  end

  defp session_for!(user) do
    {:ok, device} =
      Devices.claim_for_user(user, %{
        "id" => Ecto.UUID.generate(),
        "platform" => "ios",
        "app_version" => "1.0",
        "os_version" => "17.0",
        "model" => "iPhone"
      })

    {:ok, %{token: token}} = Accounts.issue_session(user, device)
    token
  end

  defp jobs, do: all_enqueued(worker: PasswordResetWorker)

  defp json_body(conn), do: Jason.decode!(conn.resp_body)

  defp active_reset_count(user) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  defp issue_reset_token!(user) do
    {:ok, %{token: token}} = Accounts.create_password_reset_token(user.id, user.email)
    token
  end

  defp forgot_path, do: ~p"/api/v1/auth/password/forgot"
  defp reset_path, do: ~p"/api/v1/auth/password/reset"

  defp put_mailer(adapter), do: Application.put_env(:pingit_server, Mailer, adapter: adapter)

  describe "POST /api/v1/auth/password/forgot: success and enumeration" do
    test "an existing account returns 202 with the accepted body and enqueues one job for that user",
         %{conn: conn} do
      email = unique_email("known")
      user = register!(email)

      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})

      assert json_response(conn, 202) == %{"status" => "accepted"}
      assert [%{args: %{"user_id" => user_id}}] = jobs()
      assert user_id == user.id
    end

    test "an unknown account returns the identical 202 and enqueues the nil-user job", %{
      conn: conn
    } do
      known_email = unique_email("known-pair")
      known = register!(known_email)

      known_conn = build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => known_email})

      unknown_conn =
        conn |> unique_conn() |> post(forgot_path(), %{"email" => unique_email("unknown")})

      assert known_conn.status == 202
      assert unknown_conn.status == 202
      assert known_conn.resp_body == unknown_conn.resp_body
      assert json_body(unknown_conn) == %{"status" => "accepted"}

      # Both accounts went through the same worker API. The unknown account enqueued the
      # nil-user job; the known account enqueued its own user ID.
      args = jobs() |> Enum.map(& &1.args) |> Enum.sort()
      assert args == Enum.sort([%{"user_id" => nil}, %{"user_id" => known.id}])
    end

    test "the response body exposes no account, token, job or worker detail", %{conn: conn} do
      email = unique_email("nodetail")
      register!(email)

      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})

      assert Map.keys(json_body(conn)) == ["status"]
      refute conn.resp_body =~ "user_id"
      refute conn.resp_body =~ email
    end

    test "repeated requests for one account coalesce to a single incomplete job, each returning 202",
         %{conn: conn} do
      email = unique_email("repeat")
      register!(email)
      ip = unique_conn(conn).remote_ip

      for _ <- 1..2 do
        response =
          build_conn() |> Map.put(:remote_ip, ip) |> post(forgot_path(), %{"email" => email})

        assert response.status == 202
      end

      assert length(jobs()) == 1
    end
  end

  describe "POST /api/v1/auth/password/forgot: validation (before any bucket or lookup)" do
    test "a missing email returns 422 keyed by email", %{conn: conn} do
      conn = conn |> unique_conn() |> post(forgot_path(), %{})

      assert %{"error" => %{"code" => "validation_failed", "details" => %{"email" => _}}} =
               json_body(conn)

      assert conn.status == 422
      assert jobs() == []
    end

    test "a non-string email returns 422", %{conn: conn} do
      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => 12_345})
      assert conn.status == 422
      assert %{"error" => %{"details" => %{"email" => _}}} = json_body(conn)
    end

    test "a malformed email returns 422", %{conn: conn} do
      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => "not-an-address"})
      assert conn.status == 422
      assert %{"error" => %{"details" => %{"email" => ["is invalid"]}}} = json_body(conn)
    end

    test "malformed JSON returns the existing HTTP 400 envelope", %{conn: conn} do
      # The body parser raises; the endpoint renders it as the JSON 400 envelope.
      {400, _headers, body} =
        assert_error_sent 400, fn ->
          conn
          |> unique_conn()
          |> put_req_header("content-type", "application/json")
          |> post(forgot_path(), "{not json")
        end

      assert %{"error" => %{"code" => "bad_request"}} = Jason.decode!(body)
      assert jobs() == []
    end

    test "a malformed email returns 422 even when the mailer is unavailable", %{conn: conn} do
      put_mailer(PingitServer.Mailer.Unavailable)

      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => "bad"})

      assert conn.status == 422
      assert jobs() == []
    end
  end

  describe "POST /api/v1/auth/password/forgot: service conditions" do
    test "a mailer that is not configured returns 503 for a known account and enqueues nothing",
         %{conn: conn} do
      email = unique_email("nomailer")
      register!(email)
      put_mailer(PingitServer.Mailer.Unavailable)

      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})

      assert conn.status == 503
      assert %{"error" => %{"code" => "service_unavailable"}} = json_body(conn)
      assert jobs() == []
    end

    test "a mailer that is not configured returns the same 503 for an unknown account", %{
      conn: conn
    } do
      put_mailer(PingitServer.Mailer.Unavailable)

      known =
        conn
        |> unique_conn()
        |> post(forgot_path(), %{"email" => register!(unique_email("k")).email})

      unknown =
        build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => unique_email("u")})

      assert known.status == 503 and unknown.status == 503
      assert known.resp_body == unknown.resp_body
    end

    test "a limiter outage returns 503 fail-closed, without Retry-After", %{
      conn: conn,
      original_limits: original
    } do
      put_limits(original, name: :no_such_rate_limiter)

      conn = conn |> unique_conn() |> post(forgot_path(), %{"email" => unique_email("outage")})

      assert conn.status == 503
      assert get_resp_header(conn, "retry-after") == []
      assert jobs() == []
    end

    test "the enqueue-failure and mailer-unavailable mappings return 503 with no detail", %{
      conn: conn
    } do
      for reason <- [:enqueue_failed, :mailer_unavailable] do
        response = FallbackController.call(build_conn(), {:error, reason})
        assert response.status == 503

        assert json_body(response) == %{
                 "error" => %{
                   "code" => "service_unavailable",
                   "message" => "The service is temporarily unavailable.",
                   "details" => %{}
                 }
               }
      end

      _ = conn
    end
  end

  describe "POST /api/v1/auth/password/forgot: rate limits" do
    test "the IP bucket applies across different emails", %{conn: conn, original_limits: original} do
      put_limits(original, forgot_ip: [capacity: 2, period_s: 3600])
      ip = unique_conn(conn).remote_ip

      statuses =
        for _ <- 1..3 do
          build_conn()
          |> Map.put(:remote_ip, ip)
          |> post(forgot_path(), %{"email" => unique_email("ip")})
          |> Map.fetch!(:status)
        end

      assert statuses == [202, 202, 429]
    end

    test "the per-email bucket limits one address, and is keyed by HMAC not plaintext", %{
      conn: conn,
      original_limits: original
    } do
      put_limits(original, forgot_email: [capacity: 1, period_s: 3600])
      email = unique_email("emailbucket")

      first = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})
      second = build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => email})

      other =
        build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => unique_email("other")})

      assert first.status == 202
      assert second.status == 429
      assert other.status == 202

      # The limiter state holds HMAC keys only; the plaintext address appears nowhere.
      refute inspect(RateLimiter.dump()) =~ email
    end

    test "a 429 has an integer Retry-After of at least one second and the generic body", %{
      conn: conn,
      original_limits: original
    } do
      put_limits(original, forgot_email: [capacity: 1, period_s: 3600])
      email = unique_email("retry")
      _ = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})

      limited = build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => email})

      assert limited.status == 429
      [retry_after] = get_resp_header(limited, "retry-after")
      assert {seconds, ""} = Integer.parse(retry_after)
      assert seconds >= 1
      assert %{"error" => %{"code" => "rate_limited", "details" => %{}}} = json_body(limited)
    end

    test "the per-email limit returns the same 429 shape as the IP limit", %{
      conn: conn,
      original_limits: original
    } do
      put_limits(original, forgot_email: [capacity: 1, period_s: 3600])
      email = unique_email("same-shape")
      _ = conn |> unique_conn() |> post(forgot_path(), %{"email" => email})
      by_email = build_conn() |> unique_conn() |> post(forgot_path(), %{"email" => email})

      put_limits(original, forgot_ip: [capacity: 1, period_s: 3600])
      ip = unique_conn(conn).remote_ip

      _ =
        build_conn()
        |> Map.put(:remote_ip, ip)
        |> post(forgot_path(), %{"email" => unique_email("a")})

      by_ip =
        build_conn()
        |> Map.put(:remote_ip, ip)
        |> post(forgot_path(), %{"email" => unique_email("b")})

      assert by_email.status == 429 and by_ip.status == 429
      assert by_email.resp_body == by_ip.resp_body
    end
  end

  describe "logging and privacy" do
    test "no email address or token appears in logs during a forgot request", %{conn: conn} do
      email = unique_email("logs")
      register!(email)

      log =
        capture_log(fn ->
          conn |> unique_conn() |> post(forgot_path(), %{"email" => email})
        end)

      refute log =~ email
    end
  end

  describe "POST /api/v1/auth/password/reset" do
    test "a valid token returns 204 with no body, changes the password, and revokes sessions", %{
      conn: conn
    } do
      email = unique_email("reset-ok")
      user = register!(email)
      session = session_for!(user)
      token = issue_reset_token!(user)

      conn =
        conn
        |> unique_conn()
        |> post(reset_path(), %{"token" => token, "password" => @new_password})

      assert conn.status == 204
      assert conn.resp_body == ""
      assert {:error, :unauthorized} = Accounts.verify_session(session)
      assert {:ok, _} = Accounts.authenticate(email, @new_password)
      assert {:error, :invalid_credentials} = Accounts.authenticate(email, @password)
    end

    test "other unused reset tokens are revoked by a successful reset", %{conn: conn} do
      user = register!(unique_email("reset-others"))
      issue_reset_token!(user)
      token = issue_reset_token!(user)

      assert active_reset_count(user) == 1

      conn =
        conn
        |> unique_conn()
        |> post(reset_path(), %{"token" => token, "password" => @new_password})

      assert conn.status == 204
      assert active_reset_count(user) == 0
    end

    test "invalid, expired, reused and revoked tokens return the identical generic 422" do
      user = register!(unique_email("reset-generic"))

      random = Token.encode(Token.generate())

      reused = issue_reset_token!(user)

      assert build_conn()
             |> unique_conn()
             |> post(reset_path(), %{"token" => reused, "password" => @new_password})
             |> Map.get(:status) == 204

      expired = issue_reset_token!(user)

      Repo.update_all(
        from(t in UserToken,
          where: t.user_id == ^user.id and t.context == "reset_password" and is_nil(t.revoked_at)
        ),
        set: [expires_at: DateTime.add(DateTime.utc_now(), -60, :second)]
      )

      revoked = issue_reset_token!(user)
      {:ok, _} = Accounts.revoke_reset_token(revoked)

      responses =
        for token <- [random, reused, expired, revoked] do
          build_conn()
          |> unique_conn()
          |> post(reset_path(), %{"token" => token, "password" => @new_password})
        end

      for response <- responses do
        assert response.status == 422

        assert json_body(response) == %{
                 "error" => %{
                   "code" => "validation_failed",
                   "message" => "The request could not be processed.",
                   "details" => %{"token" => ["is invalid or has expired"]}
                 }
               }
      end

      assert responses |> Enum.map(& &1.resp_body) |> Enum.uniq() |> length() == 1
    end

    test "a missing token returns 422 with the token detail", %{conn: conn} do
      conn = conn |> unique_conn() |> post(reset_path(), %{"password" => @new_password})
      assert conn.status == 422

      assert %{"error" => %{"details" => %{"token" => ["is invalid or has expired"]}}} =
               json_body(conn)
    end

    test "a missing password returns 422 with the password detail and does not consume the token",
         %{conn: conn} do
      user = register!(unique_email("reset-nopw"))
      token = issue_reset_token!(user)

      conn = conn |> unique_conn() |> post(reset_path(), %{"token" => token})
      assert conn.status == 422
      assert %{"error" => %{"details" => %{"password" => _}}} = json_body(conn)

      assert build_conn()
             |> unique_conn()
             |> post(reset_path(), %{"token" => token, "password" => @new_password})
             |> Map.get(:status) == 204
    end

    test "password policy failures return 422 under password and do not consume the token" do
      user = register!(unique_email("reset-policy"))
      token = issue_reset_token!(user)

      bad_passwords = [
        "short",
        String.duplicate("a", 1025),
        "has-a-" <> <<0>> <> "-nul-inside"
      ]

      for bad <- bad_passwords do
        response =
          build_conn()
          |> unique_conn()
          |> post(reset_path(), %{"token" => token, "password" => bad})

        assert response.status == 422
        assert %{"error" => %{"details" => %{"password" => _}}} = json_body(response)
      end

      assert build_conn()
             |> unique_conn()
             |> post(reset_path(), %{"token" => token, "password" => @new_password})
             |> Map.get(:status) == 204
    end

    test "a reset succeeds while the mailer is unavailable, using a token issued earlier", %{
      conn: conn
    } do
      user = register!(unique_email("reset-nomail"))
      token = issue_reset_token!(user)
      put_mailer(PingitServer.Mailer.Unavailable)

      conn =
        conn
        |> unique_conn()
        |> post(reset_path(), %{"token" => token, "password" => @new_password})

      assert conn.status == 204
    end

    test "extra identifier keys are ignored: the token's own account is the only one changed", %{
      conn: conn
    } do
      user = register!(unique_email("reset-idor"))
      victim = register!(unique_email("reset-victim"))
      victim_hash = Repo.get!(User, victim.id).hashed_password
      token = issue_reset_token!(user)

      conn =
        conn
        |> unique_conn()
        |> post(reset_path(), %{
          "token" => token,
          "password" => @new_password,
          "user_id" => victim.id,
          "id" => victim.id
        })

      assert conn.status == 204
      assert Repo.get!(User, victim.id).hashed_password == victim_hash
      assert {:ok, _} = Accounts.authenticate(user.email, @new_password)
    end

    test "the reset rate limit returns 429 on the request after its capacity", %{
      conn: conn,
      original_limits: original
    } do
      put_limits(original, reset_ip: [capacity: 2, period_s: 900])
      ip = unique_conn(conn).remote_ip

      statuses =
        for _ <- 1..3 do
          build_conn()
          |> Map.put(:remote_ip, ip)
          |> post(reset_path(), %{
            "token" => Token.encode(Token.generate()),
            "password" => @new_password
          })
          |> Map.fetch!(:status)
        end

      assert statuses == [422, 422, 429]
    end

    test "no token or password appears in logs during a reset request", %{conn: conn} do
      user = register!(unique_email("reset-logs"))
      token = issue_reset_token!(user)

      log =
        capture_log(fn ->
          conn
          |> unique_conn()
          |> post(reset_path(), %{"token" => token, "password" => @new_password})
        end)

      refute log =~ token
      refute log =~ @new_password
    end
  end

  describe "concurrent rate limiting" do
    test "concurrent checks on one bucket admit exactly its capacity", %{
      original_limits: original
    } do
      put_limits(original, forgot_email: [capacity: 5, period_s: 3600])
      key = {:concurrency_probe, System.unique_integer([:positive])}

      results =
        1..20
        |> Enum.map(fn _ ->
          Task.async(fn -> RateLimiter.check_and_consume(RateLimiter, [{key, 5, 3_600_000}]) end)
        end)
        |> Enum.map(&Task.await/1)

      assert Enum.count(results, &(&1 == :ok)) == 5
      assert Enum.count(results, &match?({:error, :rate_limited, _}, &1)) == 15
    end
  end
end
