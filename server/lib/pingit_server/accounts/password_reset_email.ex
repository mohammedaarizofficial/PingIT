defmodule PingitServer.Accounts.PasswordResetEmail do
  @moduledoc """
  Plain-text password-reset email (M1-F S3).

  The token is shown for manual entry in the app (module-1-authentication.md section 8). The
  email contains no URL and no deep link. The sender comes from `:pingit_server, :mail_from`.
  When that is unset the message has no sender, and Swoosh rejects delivery with
  `:from_not_set`. No sender or domain is invented here.
  """

  import Swoosh.Email

  @subject "Your PingIT password reset code"

  @spec build(String.t(), String.t(), DateTime.t()) :: Swoosh.Email.t()
  def build(recipient, token, %DateTime{} = expires_at) do
    message =
      new()
      |> to(recipient)
      |> subject(@subject)
      |> text_body(body(token, expires_at))

    case Application.get_env(:pingit_server, :mail_from) do
      nil -> message
      sender -> from(message, sender)
    end
  end

  @doc false
  @spec body(String.t(), DateTime.t()) :: String.t()
  def body(token, %DateTime{} = expires_at) do
    """
    Use this code to reset your PingIT password in the app:

    #{token}

    The code works once. It expires one hour after it was issued, at #{Calendar.strftime(expires_at, "%Y-%m-%d %H:%M")} UTC.

    If you did not ask to reset your password, ignore this email. Your password has not changed.
    """
  end
end
