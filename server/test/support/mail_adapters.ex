defmodule PingitServer.Test.MailAdapters do
  @moduledoc """
  Test-only Swoosh adapters for M1-F S3. Each test selects a behaviour through application
  configuration and restores it on exit. None of them sends real mail.
  """

  defmodule Controlled do
    @moduledoc """
    Behaviour is chosen by `:controlled_mail_mode`:

      * `:record` sends `{:sent, email}` to `:controlled_mail_pid`.
      * `:provider_error` returns an error whose term contains sentinel values.
      * `:raise` raises a message containing a sentinel value.
      * `:block` blocks the sender for the address in `:controlled_mail_block_address` until it
        receives `:release`, and reports `{:blocked, pid}` to `:controlled_mail_pid`.
    """
    use Swoosh.Adapter

    @impl true
    def deliver(email, config) do
      case Application.get_env(:pingit_server, :controlled_mail_mode, :record) do
        :record ->
          record(email)

        :provider_error ->
          # Reports the attempted email (including the raw token in its body) to the test, then
          # fails with a provider error that carries the body, the address and the credential.
          send(Application.get_env(:pingit_server, :controlled_mail_pid), {:attempted, email})

          {:error,
           %{
             response: "SENTINEL-PROVIDER-BODY for " <> address(email),
             body: email.text_body,
             to: address(email),
             credential: config[:api_key]
           }}

        :raise ->
          raise "SENTINEL-EXCEPTION for " <> address(email)

        # Unexpected failures: an exception, an exit and a throw, each carrying a token, an
        # address, a body and a credential. Each reports the attempted email first.
        :unexpected_raise ->
          report_attempt(email)

          raise "SENTINEL-RAISE body=#{email.text_body} to=#{address(email)} credential=#{config[:api_key]}"

        :unexpected_exit ->
          report_attempt(email)
          exit({:SENTINEL_EXIT, email.text_body, address(email), config[:api_key]})

        :unexpected_throw ->
          report_attempt(email)
          throw({:SENTINEL_THROW, email.text_body, address(email), config[:api_key]})

        :raise_argument ->
          # An unrelated programming error that happens to be an ArgumentError.
          raise ArgumentError, "unrelated programming error"

        :block ->
          block(email)
      end
    end

    @impl true
    def deliver_many(_emails, _config), do: {:error, :not_supported}

    defp report_attempt(email) do
      send(Application.get_env(:pingit_server, :controlled_mail_pid), {:attempted, email})
    end

    defp record(email) do
      send(Application.get_env(:pingit_server, :controlled_mail_pid), {:sent, email})
      {:ok, %{id: "controlled"}}
    end

    defp block(email) do
      if address(email) == Application.get_env(:pingit_server, :controlled_mail_block_address) do
        send(Application.get_env(:pingit_server, :controlled_mail_pid), {:blocked, self()})

        receive do
          :release -> record(email)
        after
          60_000 -> {:error, :timeout}
        end
      else
        record(email)
      end
    end

    defp address(%Swoosh.Email{to: [{_name, address} | _]}), do: address
    defp address(_email), do: ""
  end

  defmodule FakeProvider do
    @moduledoc """
    A provider adapter whose only requirement is an `:api_key`. Used to exercise configuration
    validation. It never delivers.
    """
    use Swoosh.Adapter, required_config: [:api_key]

    @impl true
    def deliver(_email, _config), do: {:ok, %{id: "fake"}}

    @impl true
    def deliver_many(_emails, _config), do: {:ok, []}
  end
end
