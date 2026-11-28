defmodule PingitServerWeb.ErrorJSONTest do
  use PingitServerWeb.ConnCase, async: true

  alias PingitServerWeb.ErrorJSON

  test "renders 404" do
    assert ErrorJSON.render("404.json", %{}) == %{
             error: %{
               code: "not_found",
               message: "The requested resource was not found.",
               details: %{}
             }
           }
  end

  test "renders 500" do
    assert ErrorJSON.render("500.json", %{}) == %{
             error: %{
               code: "internal_error",
               message: "An internal error occurred.",
               details: %{}
             }
           }
  end

  test "maps other statuses to fixed codes" do
    assert %{error: %{code: "bad_request"}} = ErrorJSON.render("400.json", %{})
    assert %{error: %{code: "bad_request"}} = ErrorJSON.render("405.json", %{})
    assert %{error: %{code: "unauthorized"}} = ErrorJSON.render("401.json", %{})
    assert %{error: %{code: "validation_failed"}} = ErrorJSON.render("422.json", %{})
    assert %{error: %{code: "internal_error"}} = ErrorJSON.render("502.json", %{})
  end

  test "renders 429 and 503 (M1-C4)" do
    assert ErrorJSON.render("429.json", %{}) == %{
             error: %{
               code: "rate_limited",
               message: "Too many requests. Try again later.",
               details: %{}
             }
           }

    assert ErrorJSON.render("503.json", %{}) == %{
             error: %{
               code: "service_unavailable",
               message: "The service is temporarily unavailable.",
               details: %{}
             }
           }
  end

  test "does not echo exception data from endpoint error assigns" do
    assigns = %{reason: %RuntimeError{message: "secret detail"}, stack: [], kind: :error}
    assert inspect(ErrorJSON.render("500.json", assigns)) =~ "internal_error"
    refute inspect(ErrorJSON.render("500.json", assigns)) =~ "secret detail"
  end
end
