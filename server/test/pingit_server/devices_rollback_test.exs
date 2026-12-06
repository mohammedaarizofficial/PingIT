defmodule PingitServer.DevicesRollbackTest do
  # M1-F S7: a failure after an earlier write must not leave partial state in the designation
  # and revocation transactions.
  #
  # The failure is injected by a BEFORE UPDATE trigger created inside this test's sandbox
  # transaction. No production code path changes. The trigger disappears when the test rolls
  # back. The module is not async because creating triggers takes table locks.
  use PingitServer.DataCase, async: false

  import Ecto.Query, only: [from: 2]
  import PingitServerWeb.AuthHelpers

  alias PingitServer.Accounts
  alias PingitServer.Accounts.UserToken
  alias PingitServer.Devices
  alias PingitServer.Devices.Device

  # Raises on any change to a user's reminder designation, so the write that follows the
  # earlier writes in revoke_device/2 fails.
  defp fail_user_designation_changes! do
    Repo.query!("""
    CREATE OR REPLACE FUNCTION pingit_s7_fail_designation() RETURNS trigger AS $$
    BEGIN
      IF OLD.reminder_ownership_id IS DISTINCT FROM NEW.reminder_ownership_id THEN
        RAISE EXCEPTION 'injected designation failure' USING ERRCODE = 'P0001';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
    """)

    Repo.query!("""
    CREATE TRIGGER pingit_s7_fail_designation BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION pingit_s7_fail_designation()
    """)
  end

  # Raises when a session token is revoked, so the token step of revoke_device/2 fails after
  # the device row has already been written.
  defp fail_token_revocation! do
    Repo.query!("""
    CREATE OR REPLACE FUNCTION pingit_s7_fail_token_revoke() RETURNS trigger AS $$
    BEGIN
      IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'injected token failure' USING ERRCODE = 'P0001';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
    """)

    Repo.query!("""
    CREATE TRIGGER pingit_s7_fail_token_revoke BEFORE UPDATE ON user_tokens
    FOR EACH ROW EXECUTE FUNCTION pingit_s7_fail_token_revoke()
    """)
  end

  defp device_state(id), do: Repo.get!(Device, id).revoked_at

  defp active_session_tokens(device_id) do
    Repo.aggregate(
      from(t in UserToken,
        where: t.device_id == ^device_id and t.context == "session" and is_nil(t.revoked_at)
      ),
      :count
    )
  end

  defp designation(user_id), do: PingitServerWeb.AuthHelpers.reminder_device_id(user_id)

  describe "revoke_device/2" do
    test "a failure at the designation step leaves the device, its tokens and the designation unchanged" do
      a = create_session()
      {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => a.device.id})
      fail_user_designation_changes!()

      # The device and the tokens have already been written when the designation step fails.
      assert_raise Postgrex.Error, fn -> Devices.revoke_device(a.user, a.device.id) end

      assert device_state(a.device.id) == nil
      assert active_session_tokens(a.device.id) == 1
      assert designation(a.user.id) == a.device.id
      assert {:ok, _} = Accounts.verify_session(a.token)
    end

    test "a failure while revoking session tokens leaves the device active and the designation in place" do
      a = create_session()
      {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => a.device.id})
      fail_token_revocation!()

      # The device row is written before the token step, so it must roll back too.
      assert_raise Postgrex.Error, fn -> Devices.revoke_device(a.user, a.device.id) end

      assert device_state(a.device.id) == nil
      assert active_session_tokens(a.device.id) == 1
      assert designation(a.user.id) == a.device.id
      assert {:ok, _} = Accounts.verify_session(a.token)
    end
  end

  describe "designate_reminder_device/2" do
    test "a failed designation leaves the previous designation unchanged" do
      a = create_session()
      other = session_for(a.user)
      {:ok, _} = Devices.designate_reminder_device(a.user, %{"device_id" => a.device.id})
      fail_user_designation_changes!()

      assert_raise Postgrex.Error, fn ->
        Devices.designate_reminder_device(a.user, %{"device_id" => other.device.id})
      end

      assert designation(a.user.id) == a.device.id
      assert device_state(other.device.id) == nil
    end
  end
end
