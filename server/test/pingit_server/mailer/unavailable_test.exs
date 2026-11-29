defmodule PingitServer.Mailer.UnavailableTest do
  use ExUnit.Case, async: true

  alias PingitServer.Mailer.Unavailable

  # A message with recognisable content. None of it may appear in the adapter's result.
  @email Swoosh.Email.new(
           to: "recipient@example.test",
           from: {"PingIT", "sender@example.test"},
           subject: "Reset sentinel subject",
           text_body: "Reset sentinel body"
         )

  test "deliver/2 never delivers and returns a generic error" do
    assert {:error, :provider_not_configured} = Unavailable.deliver(@email, [])
  end

  test "deliver_many/2 never delivers and returns the same generic error" do
    assert {:error, :provider_not_configured} = Unavailable.deliver_many([@email], [])
  end

  test "the error result contains no recipient, subject or body" do
    inspected = inspect(Unavailable.deliver(@email, []))
    refute inspected =~ "recipient@example.test"
    refute inspected =~ "Reset sentinel"
  end
end
