defmodule PingitServerWeb.ApiSpec do
  @moduledoc """
  The single source of the OpenAPI 3.0.3 document for the PingIT API.

  The document is built by hand from `OpenApiSpex` structs. It describes the current
  behaviour of the controllers and plugs; it does not validate requests or responses at
  runtime (request validation stays in Ecto changesets).

  Documented: `/api/health` and the Module 1 authentication routes (JSON only). The
  development-only `/api/openapi` and `/api/docs` routes and the `/dev/*` tools are
  deliberately not part of the document.

  Export with `mix openapi.export`; verify with `mix openapi.export --check`.
  """
  @behaviour OpenApiSpex.OpenApi

  alias OpenApiSpex.{
    Components,
    Header,
    Info,
    MediaType,
    OpenApi,
    Operation,
    Parameter,
    PathItem,
    Reference,
    RequestBody,
    Response,
    Schema,
    SecurityScheme,
    Server
  }

  @error_codes ~w(unauthorized not_found validation_failed conflict rate_limited service_unavailable bad_request internal_error)

  # The API document version follows the project version in mix.exs.
  @version Mix.Project.config()[:version]

  def error_codes, do: @error_codes

  @impl OpenApiSpex.OpenApi
  def spec do
    %OpenApi{
      openapi: "3.0.3",
      info: %Info{
        title: "PingIT API",
        description:
          "Backend API for the PingIT reminder app. JSON only. Authenticated routes use " <>
            "a bearer session token (sensitive: never log or share it).",
        version: @version
      },
      servers: [%Server{url: "http://localhost:4000", description: "Local development"}],
      paths: paths(),
      components: components()
    }
  end

  # -- Paths ---------------------------------------------------------------------------

  defp paths do
    %{
      "/api/health" => %PathItem{get: health_op()},
      "/api/v1/auth/register" => %PathItem{post: register_op()},
      "/api/v1/auth/login" => %PathItem{post: login_op()},
      "/api/v1/auth/password/forgot" => %PathItem{post: forgot_op()},
      "/api/v1/auth/password/reset" => %PathItem{post: reset_op()},
      "/api/v1/auth/session" => %PathItem{delete: logout_op()},
      "/api/v1/me" => %PathItem{get: me_op(), patch: me_update_op()},
      "/api/v1/me/reminder-device" => %PathItem{put: reminder_device_op()},
      "/api/v1/devices" => %PathItem{get: devices_index_op()},
      "/api/v1/devices/{id}" => %PathItem{
        get: device_show_op(),
        put: device_update_op(),
        delete: device_delete_op()
      },
      "/api/v1/reminders" => %PathItem{get: reminders_index_op(), post: reminders_create_op()},
      "/api/v1/reminders/interpret" => %PathItem{post: interpret_op()},
      "/api/v1/reminders/{id}" => %PathItem{
        get: reminder_show_op(),
        patch: reminder_update_op(),
        delete: reminder_delete_op()
      },
      "/api/v1/reminders/{id}/complete" => %PathItem{post: reminder_complete_op()},
      "/api/v1/reminders/{id}/snooze" => %PathItem{post: reminder_snooze_op()},
      "/api/v1/sync" => %PathItem{get: sync_op()},
      "/api/v1/places/candidates" => %PathItem{post: places_candidates_op()}
    }
  end

  defp health_op do
    %Operation{
      operationId: "health",
      tags: ["infrastructure"],
      summary: "Liveness check",
      description:
        "Public. Liveness only: no database query, no authentication, no environment or " <>
          "version information.",
      security: [],
      responses: %{200 => json_response("Service is alive.", schema_ref("Health"))}
    }
  end

  defp register_op do
    %Operation{
      operationId: "register",
      tags: ["auth"],
      summary: "Register an account",
      description:
        "Public. The response is generic by design: a new email and an already registered " <>
          "email return the identical 202 body and status, so the endpoint cannot be used " <>
          "to discover which emails have accounts. No session is issued and no email " <>
          "verification is required; sign in with `POST /api/v1/auth/login` afterwards. " <>
          "Rate limit: 5 attempts per hour per client IP. Unknown JSON keys are ignored.",
      security: [],
      requestBody: %RequestBody{
        required: true,
        content: %{"application/json" => %MediaType{schema: schema_ref("RegisterRequest")}}
      },
      responses: %{
        202 => json_response("Request accepted.", schema_ref("RegisterAccepted")),
        400 => response_ref("BadRequest"),
        422 =>
          json_response(
            "Validation failed. `error.details` is keyed by field name " <>
              "(email, password, display_name, timezone, locale), each with a list of messages.",
            schema_ref("ErrorEnvelope")
          ),
        429 => response_ref("RateLimited"),
        503 => response_ref("ServiceUnavailable")
      }
    }
  end

  defp login_op do
    %Operation{
      operationId: "login",
      tags: ["auth"],
      summary: "Sign in and create a session for a device",
      description:
        "Public. Credentials are checked first; the device is claimed only for an " <>
          "authenticated user. Unknown email, wrong password, malformed email and oversized " <>
          "password all return the same generic 401. Re-login on the same device replaces " <>
          "that device's previous session. Rate limits: 20 attempts per 15 minutes per " <>
          "client IP and 10 per 15 minutes per normalised email; the response does not " <>
          "reveal which limit applied.",
      security: [],
      requestBody: %RequestBody{
        required: true,
        content: %{"application/json" => %MediaType{schema: schema_ref("LoginRequest")}}
      },
      responses: %{
        200 => json_response("Session created.", schema_ref("Session")),
        400 => response_ref("BadRequest"),
        401 => response_ref("Unauthorized"),
        422 =>
          json_response(
            "Validation failed. A missing or non-string email, password or device is " <>
              "reported under that key. Invalid device attributes are reported under flat " <>
              "keys (id, platform, app_version, os_version, model). A device that belongs to " <>
              "another user, is revoked, or is registered for another platform returns " <>
              "details `{}`.",
            schema_ref("ErrorEnvelope")
          ),
        429 => response_ref("RateLimited"),
        503 => response_ref("ServiceUnavailable")
      }
    }
  end

  defp forgot_op do
    %Operation{
      operationId: "forgotPassword",
      tags: ["auth"],
      summary: "Request a password-reset email",
      description:
        "Public. Returns the same 202 body for a known and an unknown email, so the response " <>
          "does not reveal whether an account exists. Delivery is asynchronous: a reset email is " <>
          "queued and sent in the background, and only the most recent unused token works. " <>
          "Validation runs first (422 for a missing, non-string or malformed email). Then the " <>
          "rate limits apply: 5 requests per hour per client IP and 3 per hour per normalised " <>
          "email. Returns 503 when no mail provider is configured, and 503 when the request " <>
          "cannot be queued.",
      security: [],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ForgotPasswordRequest")}
        }
      },
      responses: %{
        202 => json_response("Request accepted.", schema_ref("ForgotAccepted")),
        400 => response_ref("BadRequest"),
        422 =>
          json_response(
            "Validation failed. The email is missing, not a string, or malformed; " <>
              "`error.details` is keyed by `email`.",
            schema_ref("ErrorEnvelope")
          ),
        429 => response_ref("RateLimited"),
        503 => response_ref("ServiceUnavailable")
      }
    }
  end

  defp reset_op do
    %Operation{
      operationId: "resetPassword",
      tags: ["auth"],
      summary: "Set a new password with a reset token",
      description:
        "Public. Consumes the single-use token from the reset email, sets the new password, " <>
          "revokes every session of the account and every other unused reset token. The " <>
          "password policy is checked before the token. Any unusable token (invalid, expired, " <>
          "already used or revoked) returns the same 422 with a generic message. Rate limit: " <>
          "20 requests per 15 minutes per client IP. Unknown keys, including any user " <>
          "identifier, are ignored.",
      security: [],
      requestBody: %RequestBody{
        required: true,
        content: %{"application/json" => %MediaType{schema: schema_ref("ResetPasswordRequest")}}
      },
      responses: %{
        204 => %Response{description: "Password changed. No response body."},
        400 => response_ref("BadRequest"),
        422 =>
          json_response(
            "Validation failed. An unusable token is reported under `token` as \"is invalid or " <>
              "has expired\". A password that fails the policy is reported under `password`.",
            schema_ref("ErrorEnvelope")
          ),
        429 => response_ref("RateLimited")
      }
    }
  end

  defp logout_op do
    %Operation{
      operationId: "logout",
      tags: ["auth"],
      summary: "End the presented session (recoverable logout)",
      description:
        "Ends only the session of the presented bearer token. `X-Device-Id` is not required and " <>
          "is never authorization. The token is resolved by its hash, including expired and " <>
          "revoked rows. Returns 204 when the session is ended, when its ownership was already " <>
          "released (so a retry succeeds), or when an expired or revoked session's active " <>
          "ownership is released because no live session still holds it. Returns the generic 401 " <>
          "for an unknown or malformed token, and for a superseded token whose active ownership a " <>
          "live session still references; nothing changes in those cases. Returns 429 when the " <>
          "per-IP limit is exceeded. Responses never reveal whether a token exists or is expired, " <>
          "revoked or superseded.",
      security: [%{"bearerAuth" => []}],
      responses: %{
        204 => %Response{description: "Session ended, or already ended. No response body."},
        401 => response_ref("Unauthorized"),
        429 => response_ref("RateLimited")
      }
    }
  end

  defp me_op do
    %Operation{
      operationId: "me",
      tags: ["user"],
      summary: "Current user",
      description:
        "Requires the bearer token and the `X-Device-Id` of the device the session belongs " <>
          "to. Every authentication failure returns the same generic 401: missing, malformed, " <>
          "unknown, expired or revoked token; revoked device; deleted user; missing, " <>
          "malformed or mismatched `X-Device-Id`.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      responses: %{
        200 => json_response("The authenticated user.", schema_ref("MeResponse")),
        401 => response_ref("Unauthorized")
      }
    }
  end

  defp me_update_op do
    %Operation{
      operationId: "updateMe",
      tags: ["user"],
      summary: "Update the current user's profile",
      description:
        "Requires the bearer token and `X-Device-Id`, as for `GET /api/v1/me`. Only " <>
          "`display_name`, `timezone` and `locale` can change. An empty body returns the " <>
          "current user unchanged. Server-owned fields (`settings`, `email`, `user_id`, " <>
          "`hashed_password`, `confirmed_at`, `reminder_device_id`) and any other unknown " <>
          "field are rejected with `422 validation_failed`, and nothing is changed.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      requestBody: %RequestBody{
        required: false,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ProfileUpdateRequest")}
        }
      },
      responses: %{
        200 => json_response("The updated user.", schema_ref("MeResponse")),
        401 => response_ref("Unauthorized"),
        422 =>
          json_response(
            "Validation failed. Field names are the keys of `details`; values are messages " <>
              "only and never echo the submitted value.",
            schema_ref("ErrorEnvelope")
          )
      }
    }
  end

  defp reminder_device_op do
    %Operation{
      operationId: "updateReminderDevice",
      tags: ["user"],
      summary: "Designate the reminder device",
      description:
        "Requires the bearer token and `X-Device-Id`. The device must be an active device of " <>
          "the caller. A foreign, missing or revoked device returns the same `404 not_found`, " <>
          "and nothing changes. The body accepts only `device_id`.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ReminderDeviceRequest")}
        }
      },
      responses: %{
        200 => json_response("The updated user.", schema_ref("MeResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        422 =>
          json_response(
            "Validation failed: `device_id` missing, null or not a UUID, or an unknown field.",
            schema_ref("ErrorEnvelope")
          )
      }
    }
  end

  defp devices_index_op do
    %Operation{
      operationId: "listDevices",
      tags: ["devices"],
      summary: "List the caller's active devices",
      description:
        "Requires the bearer token and `X-Device-Id`. Returns only the caller's active devices, " <>
          "newest first. Revoked devices and other users' devices are never included.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      responses: %{
        200 => json_response("The caller's active devices.", schema_ref("DevicesResponse")),
        401 => response_ref("Unauthorized")
      }
    }
  end

  defp device_show_op do
    %Operation{
      operationId: "getDevice",
      tags: ["devices"],
      summary: "Get one of the caller's devices",
      description:
        "Requires the bearer token and `X-Device-Id`. Returns an active device owned by the " <>
          "caller. A foreign, missing, revoked or malformed id returns the same `404 not_found`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        device_id_path_param()
      ],
      responses: %{
        200 => json_response("The device.", schema_ref("DeviceResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound")
      }
    }
  end

  defp device_update_op do
    %Operation{
      operationId: "updateDevice",
      tags: ["devices"],
      summary: "Replace a device's editable metadata",
      description:
        "Full replacement of `app_version`, `os_version` and `model`; all three are required. " <>
          "Any other field, including `id`, `platform`, `push_token`, `capabilities`, " <>
          "`last_seen_at` and `user_id`, is rejected with `422 validation_failed` and nothing " <>
          "changes. A foreign, missing, revoked or malformed id returns `404 not_found`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        device_id_path_param()
      ],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("DeviceUpdateRequest")}
        }
      },
      responses: %{
        200 => json_response("The updated device.", schema_ref("DeviceResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        422 =>
          json_response(
            "Validation failed: a required field is missing or invalid, or a field is not allowed.",
            schema_ref("ErrorEnvelope")
          )
      }
    }
  end

  defp device_delete_op do
    %Operation{
      operationId: "revokeDevice",
      tags: ["devices"],
      summary: "Revoke a device",
      description:
        "Soft-revokes the device (it is not physically deleted), revokes its session tokens and " <>
          "clears the reminder designation if it points at this device, all in one transaction. " <>
          "Revoking the caller's own current device is allowed; that token then fails " <>
          "authentication. A foreign, missing or already revoked id returns `404 not_found`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        device_id_path_param()
      ],
      responses: %{
        204 => %Response{description: "Device revoked. No response body."},
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound")
      }
    }
  end

  defp reminders_index_op do
    %Operation{
      operationId: "listReminders",
      tags: ["reminders"],
      summary: "List the caller's reminders",
      description:
        "Requires the bearer token and `X-Device-Id`. Returns the caller's reminders, newest " <>
          "first. Deleted reminders are excluded. `status` is optional.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        %Parameter{
          name: "status",
          in: :query,
          required: false,
          schema: %Schema{type: :string, enum: ["active", "completed", "cancelled"]}
        }
      ],
      responses: %{
        200 => json_response("The caller's reminders.", schema_ref("RemindersResponse")),
        401 => response_ref("Unauthorized"),
        422 => json_response("`status` is not a supported value.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp reminders_create_op do
    %Operation{
      operationId: "createReminder",
      tags: ["reminders"],
      summary: "Create a reminder",
      description:
        "Creates a time reminder (`trigger_type` `time`, with `scheduled_at`) or a location " <>
          "reminder (`trigger_type` `location`, with `place_categories`). Only the documented " <>
          "fields are accepted. The owner, status and `lock_version` are set by the server.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ReminderCreateRequest")}
        }
      },
      responses: %{
        201 => json_response("The created reminder.", schema_ref("ReminderResponse")),
        401 => response_ref("Unauthorized"),
        422 => json_response("Validation failed.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp interpret_op do
    %Operation{
      operationId: "interpretReminder",
      tags: ["reminders"],
      summary: "Interpret a reminder request (no persistence)",
      description:
        "Interprets free text with the AI provider and returns a validated result. It never " <>
          "creates or changes a reminder. `status` `ready` describes a reminder that could be " <>
          "created; `needs_clarification` returns one question. Provider failures return a generic " <>
          "`503 service_unavailable`.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("InterpretRequest")}
        }
      },
      responses: %{
        200 =>
          json_response("The validated interpretation.", schema_ref("InterpretationResponse")),
        401 => response_ref("Unauthorized"),
        422 => json_response("Validation failed.", schema_ref("ErrorEnvelope")),
        429 => response_ref("RateLimited"),
        503 => response_ref("ServiceUnavailable")
      }
    }
  end

  defp places_candidates_op do
    %Operation{
      operationId: "placesCandidates",
      tags: ["places"],
      summary: "Candidate places for location reminders (fixture provider)",
      description:
        "Requires the bearer token and `X-Device-Id`. The phone sends coarse geohash5 area " <>
          "keys (at most 9) and reminder categories (at most 5). The backend returns matching " <>
          "fixture places, at most 20 in total across the response. It stores nothing. The " <>
          "request must not contain coordinates: `lat` and `lng` are rejected with 422. The " <>
          "phone selects regions and registers geofences itself.",
      security: [%{"bearerAuth" => []}],
      parameters: [%Reference{"$ref": "#/components/parameters/DeviceId"}],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("PlacesCandidatesRequest")}
        }
      },
      responses: %{
        200 =>
          json_response("Candidates grouped by area.", schema_ref("PlacesCandidatesResponse")),
        401 => response_ref("Unauthorized"),
        422 => json_response("Validation failed.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp reminder_show_op do
    %Operation{
      operationId: "getReminder",
      tags: ["reminders"],
      summary: "Get one reminder",
      description:
        "Requires the bearer token and `X-Device-Id`. A foreign, missing or deleted id returns " <>
          "the same `404 not_found`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        reminder_id_path_param()
      ],
      responses: %{
        200 => json_response("The reminder.", schema_ref("ReminderResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound")
      }
    }
  end

  defp reminder_update_op do
    %Operation{
      operationId: "updateReminder",
      tags: ["reminders"],
      summary: "Edit a reminder",
      description:
        "Requires `lock_version`, which must equal the stored value (`409 conflict` otherwise). " <>
          "A completed reminder cannot be edited. `status` may be set to `active` or `cancelled` " <>
          "only; use the complete endpoint to complete a reminder.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        reminder_id_path_param()
      ],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ReminderUpdateRequest")}
        }
      },
      responses: %{
        200 => json_response("The updated reminder.", schema_ref("ReminderResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        409 => response_ref("Conflict"),
        422 => json_response("Validation failed.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp reminder_delete_op do
    %Operation{
      operationId: "deleteReminder",
      tags: ["reminders"],
      summary: "Delete a reminder",
      description:
        "Soft delete: the reminder is hidden from every later request, and its row is kept. " <>
          "`lock_version` is a required query parameter that must match the stored value.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        reminder_id_path_param(),
        %Parameter{
          name: "lock_version",
          in: :query,
          required: true,
          schema: %Schema{type: :integer, minimum: 1}
        }
      ],
      responses: %{
        204 => %Response{description: "Reminder deleted. No response body."},
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        409 => response_ref("Conflict"),
        422 => json_response("`lock_version` is missing or invalid.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp reminder_complete_op do
    %Operation{
      operationId: "completeReminder",
      tags: ["reminders"],
      summary: "Complete a reminder",
      description:
        "Completes an active reminder. Completing an already completed reminder returns it " <>
          "unchanged. A cancelled reminder returns `409 conflict`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        reminder_id_path_param()
      ],
      responses: %{
        200 => json_response("The completed reminder.", schema_ref("ReminderResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        409 => response_ref("Conflict")
      }
    }
  end

  defp reminder_snooze_op do
    %Operation{
      operationId: "snoozeReminder",
      tags: ["reminders"],
      summary: "Snooze a reminder",
      description:
        "Sets `snooze_until` on an active reminder. The time must be in the future, and " <>
          "`lock_version` must match the stored value.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        reminder_id_path_param()
      ],
      requestBody: %RequestBody{
        required: true,
        content: %{
          "application/json" => %MediaType{schema: schema_ref("ReminderSnoozeRequest")}
        }
      },
      responses: %{
        200 => json_response("The snoozed reminder.", schema_ref("ReminderResponse")),
        401 => response_ref("Unauthorized"),
        404 => response_ref("NotFound"),
        409 => response_ref("Conflict"),
        422 => json_response("Validation failed.", schema_ref("ErrorEnvelope"))
      }
    }
  end

  defp sync_op do
    %Operation{
      operationId: "sync",
      tags: ["reminders"],
      summary: "Incremental reminder sync",
      description:
        "Requires the bearer token and `X-Device-Id`. Owner-scoped. With `cursor=0` returns the " <>
          "live reminders only. With a positive cursor returns the reminders changed after it, " <>
          "including tombstones, in ascending `change_seq` order. `cursor` in the response is the " <>
          "`change_seq` of the last returned row (or the request cursor when none is returned), " <>
          "never the server head. Gaps in `change_seq` are normal. A cursor above the sequence " <>
          "head is not an error: the response is HTTP 200 with `reminders: []`, `cursor: 0`, " <>
          "`has_more: false` and `full_resync_required: true`, and the client must restart from " <>
          "cursor 0. Otherwise `full_resync_required` is `false`.",
      security: [%{"bearerAuth" => []}],
      parameters: [
        %Reference{"$ref": "#/components/parameters/DeviceId"},
        %Parameter{
          name: "cursor",
          in: :query,
          required: false,
          schema: %Schema{type: :integer, minimum: 0, default: 0}
        },
        %Parameter{
          name: "limit",
          in: :query,
          required: false,
          schema: %Schema{type: :integer, minimum: 1, maximum: 500, default: 100}
        }
      ],
      responses: %{
        200 =>
          json_response(
            "A page of changes. `full_resync_required` is `false`, or `true` for the full-resync " <>
              "envelope returned when the cursor is above the sequence head.",
            schema_ref("SyncResponse")
          ),
        401 => response_ref("Unauthorized"),
        422 =>
          json_response(
            "Invalid cursor or limit (`error.details` keyed `cursor` or `limit`).",
            schema_ref("ErrorEnvelope")
          )
      }
    }
  end

  defp reminder_id_path_param do
    %Parameter{
      name: "id",
      in: :path,
      required: true,
      description: "Reminder id (UUID). A malformed id is treated like a missing one.",
      schema: %Schema{type: :string}
    }
  end

  defp device_id_path_param do
    %Parameter{
      name: "id",
      in: :path,
      required: true,
      description:
        "Device id (UUID). A malformed id is treated like a missing one and returns `404`.",
      schema: %Schema{type: :string}
    }
  end

  # -- Components ----------------------------------------------------------------------

  defp components do
    %Components{
      securitySchemes: %{
        "bearerAuth" => %SecurityScheme{
          type: "http",
          scheme: "bearer",
          description:
            "Session token from `POST /api/v1/auth/login`, sent as " <>
              "`Authorization: Bearer <token>`. Sensitive: never log it or put it in a URL."
        }
      },
      parameters: %{
        "DeviceId" => %Parameter{
          name: "X-Device-Id",
          in: :header,
          required: true,
          description:
            "Id of the device the session was created for (the `device.id` sent at login). " <>
              "Case-insensitive. Required on `GET` and `PATCH /api/v1/me`, `PUT /api/v1/me/reminder-device` " <>
              "and every `/api/v1/devices` route.",
          schema: %Schema{type: :string, format: :uuid}
        }
      },
      responses: %{
        "Unauthorized" =>
          json_response(
            "Authentication failed. Generic by design; `details` is always `{}`.",
            schema_ref("ErrorEnvelope")
          ),
        "BadRequest" =>
          json_response(
            "Malformed request, for example a malformed JSON body.",
            schema_ref("ErrorEnvelope")
          ),
        "Conflict" =>
          json_response(
            "The reminder has changed (stale `lock_version`) or cannot be changed in its " <>
              "current state. Refresh the reminder and retry.",
            schema_ref("ErrorEnvelope")
          ),
        "NotFound" =>
          json_response(
            "The resource was not found. The same body is returned for a foreign, missing, " <>
              "revoked or malformed id, so existence is not revealed.",
            schema_ref("ErrorEnvelope")
          ),
        "RateLimited" => %Response{
          description: "Too many requests. Retry after the number of seconds in `Retry-After`.",
          headers: %{
            "Retry-After" => %Header{
              description: "Seconds to wait before retrying (integer, at least 1).",
              required: true,
              schema: %Schema{type: :integer, minimum: 1}
            }
          },
          content: %{"application/json" => %MediaType{schema: schema_ref("ErrorEnvelope")}}
        },
        "ServiceUnavailable" =>
          json_response(
            "The rate limiter is unavailable and the request is rejected (fail closed). " <>
              "No `Retry-After` header is sent.",
            schema_ref("ErrorEnvelope")
          )
      },
      schemas: schemas()
    }
  end

  defp schemas do
    %{
      "ErrorEnvelope" => %Schema{
        title: "ErrorEnvelope",
        type: :object,
        required: [:error],
        properties: %{
          error: %Schema{
            type: :object,
            required: [:code, :message, :details],
            properties: %{
              code: %Schema{type: :string, enum: @error_codes},
              message: %Schema{type: :string, description: "Fixed, generic message."},
              details: %Schema{
                type: :object,
                additionalProperties: true,
                description:
                  "Empty object unless `code` is `validation_failed`, in which case the keys " <>
                    "are field names and each value is a list of message strings."
              }
            }
          }
        },
        example: %{
          error: %{
            code: "validation_failed",
            message: "The request could not be processed.",
            details: %{password: ["should be at least 12 character(s)"]}
          }
        }
      },
      "RegisterRequest" => %Schema{
        title: "RegisterRequest",
        type: :object,
        required: [:email, :password, :display_name, :timezone],
        description: "Unknown keys are ignored.",
        properties: %{
          email: %Schema{
            type: :string,
            description:
              "Trimmed and lowercased by the server. At most 254 bytes. Must look like an " <>
                "address (conservative format check)."
          },
          password: %Schema{
            type: :string,
            format: :password,
            description:
              "12 to 1024 bytes of UTF-8 and at least 12 grapheme clusters. NUL is rejected."
          },
          display_name: %Schema{
            type: :string,
            description: "At most 100 graphemes. Control characters are rejected."
          },
          timezone: %Schema{
            type: :string,
            description: "IANA time zone name, validated against the tzdata database."
          },
          locale: %Schema{type: :string, enum: ["en"], default: "en"}
        },
        example: %{
          email: "user@example.com",
          password: "example-password-not-real",
          display_name: "Example User",
          timezone: "Europe/Berlin",
          locale: "en"
        }
      },
      "RegisterAccepted" => %Schema{
        title: "RegisterAccepted",
        type: :object,
        required: [:status],
        properties: %{status: %Schema{type: :string, enum: ["accepted"]}}
      },
      "LoginRequest" => %Schema{
        title: "LoginRequest",
        type: :object,
        required: [:email, :password, :device],
        properties: %{
          email: %Schema{type: :string},
          password: %Schema{type: :string, format: :password},
          device: schema_ref("DeviceInfo")
        },
        example: %{
          email: "user@example.com",
          password: "example-password-not-real",
          device: %{
            id: "00000000-0000-4000-8000-000000000000",
            platform: "ios",
            app_version: "1.0.0",
            os_version: "17.0",
            model: "iPhone"
          }
        }
      },
      "DeviceInfo" => %Schema{
        title: "DeviceInfo",
        type: :object,
        required: [:id, :platform, :app_version, :os_version, :model],
        description:
          "The signing-in device. The string fields must not contain control characters; " <>
            "no length limit is enforced.",
        properties: %{
          id: %Schema{
            type: :string,
            format: :uuid,
            description: "Client-generated UUID (any valid UUID version)."
          },
          platform: %Schema{type: :string, enum: ["ios", "android"]},
          app_version: %Schema{type: :string},
          os_version: %Schema{type: :string},
          model: %Schema{type: :string}
        }
      },
      "Session" => %Schema{
        title: "Session",
        type: :object,
        required: [:token, :expires_at, :user],
        properties: %{
          token: %Schema{
            type: :string,
            pattern: "^[A-Za-z0-9_-]{43}$",
            description:
              "Sensitive bearer session token: 43 characters, URL-safe Base64 without " <>
                "padding. Store it in secure storage only.",
            example: "example_token_placeholder_00000000000000000"
          },
          expires_at: %Schema{
            type: :string,
            format: :"date-time",
            description: "ISO 8601 UTC instant with microseconds."
          },
          user: schema_ref("User")
        }
      },
      "User" => %Schema{
        title: "User",
        type: :object,
        required: [:id, :email, :display_name, :timezone, :locale, :reminder_device_id],
        properties: %{
          id: %Schema{type: :string, format: :uuid},
          email: %Schema{type: :string},
          display_name: %Schema{type: :string},
          timezone: %Schema{type: :string},
          locale: %Schema{type: :string},
          reminder_device_id: %Schema{type: :string, format: :uuid, nullable: true}
        }
      },
      "MeResponse" => %Schema{
        title: "MeResponse",
        type: :object,
        required: [:user],
        properties: %{user: schema_ref("User")}
      },
      "ForgotPasswordRequest" => %Schema{
        title: "ForgotPasswordRequest",
        type: :object,
        required: [:email],
        description: "Unknown keys are ignored.",
        properties: %{
          email: %Schema{
            type: :string,
            description:
              "Trimmed and lowercased by the server. Must look like an address (conservative " <>
                "format check). The response does not depend on whether an account exists."
          }
        },
        example: %{email: "user@example.com"}
      },
      "ResetPasswordRequest" => %Schema{
        title: "ResetPasswordRequest",
        type: :object,
        required: [:token, :password],
        description: "Unknown keys, including any user identifier, are ignored.",
        properties: %{
          token: %Schema{
            type: :string,
            description:
              "The single-use token from the reset email, entered manually. URL-safe Base64 " <>
                "without padding (43 characters)."
          },
          password: %Schema{
            type: :string,
            format: :password,
            description:
              "At least 12 grapheme clusters. The server enforces a maximum of 1024 UTF-8 " <>
                "bytes (a byte limit, not a character limit, so it is not expressed as " <>
                "maxLength). NUL is rejected. Checked before the token."
          }
        },
        example: %{token: "example-token-not-real", password: "example-password-not-real"}
      },
      "ProfileUpdateRequest" => %Schema{
        title: "ProfileUpdateRequest",
        type: :object,
        additionalProperties: false,
        description:
          "Every property is optional; an empty object changes nothing. Keys other than these " <>
            "three, including server-owned fields, are rejected with 422.",
        properties: %{
          display_name: %Schema{
            type: :string,
            description:
              "At most 100 graphemes. Control characters are rejected. Blank values are rejected."
          },
          timezone: %Schema{
            type: :string,
            description: "A valid IANA time zone name, for example `Europe/Berlin`."
          },
          locale: %Schema{
            type: :string,
            enum: ["en"],
            description: "Only `en` is supported at present."
          }
        },
        example: %{display_name: "Example Name", timezone: "Europe/Berlin", locale: "en"}
      },
      "Device" => %Schema{
        title: "Device",
        type: :object,
        required: [:id, :platform, :app_version, :os_version, :model, :last_seen_at],
        description:
          "A device the caller owns. Never includes `user_id`, `push_token`, `capabilities` " <>
            "or revocation data.",
        properties: %{
          id: %Schema{type: :string, format: :uuid},
          platform: %Schema{type: :string, enum: ["ios", "android"]},
          app_version: %Schema{type: :string},
          os_version: %Schema{type: :string},
          model: %Schema{type: :string},
          last_seen_at: %Schema{type: :string, format: :"date-time", nullable: true}
        }
      },
      "DeviceResponse" => %Schema{
        title: "DeviceResponse",
        type: :object,
        required: [:device],
        properties: %{device: schema_ref("Device")}
      },
      "DevicesResponse" => %Schema{
        title: "DevicesResponse",
        type: :object,
        required: [:devices],
        properties: %{devices: %Schema{type: :array, items: schema_ref("Device")}}
      },
      "ReminderDeviceRequest" => %Schema{
        title: "ReminderDeviceRequest",
        type: :object,
        required: [:device_id],
        additionalProperties: false,
        description: "The body accepts only `device_id`. Any other key is rejected with 422.",
        properties: %{
          device_id: %Schema{
            type: :string,
            format: :uuid,
            description: "An active device owned by the caller."
          }
        },
        example: %{device_id: "00000000-0000-4000-8000-000000000000"}
      },
      "DeviceUpdateRequest" => %Schema{
        title: "DeviceUpdateRequest",
        type: :object,
        required: [:app_version, :os_version, :model],
        additionalProperties: false,
        description:
          "Full replacement of the three editable fields. Any other key is rejected with 422.",
        properties: %{
          app_version: %Schema{type: :string},
          os_version: %Schema{type: :string},
          model: %Schema{type: :string}
        },
        example: %{app_version: "1.0.1", os_version: "17.1", model: "iPhone"}
      },
      "Reminder" => %Schema{
        title: "Reminder",
        type: :object,
        required: [
          :id,
          :task,
          :trigger_type,
          :place_categories,
          :radius_m,
          :status,
          :lock_version,
          :inserted_at,
          :updated_at
        ],
        properties: %{
          id: %Schema{type: :string, format: :uuid},
          task: %Schema{type: :string, maxLength: 100},
          notes: %Schema{type: :string, maxLength: 500, nullable: true},
          trigger_type: %Schema{type: :string, enum: ["time", "location"]},
          scheduled_at: %Schema{type: :string, format: :"date-time", nullable: true},
          place_categories: %Schema{
            type: :array,
            items: %Schema{
              type: :string,
              enum: PingitServer.Reminders.Reminder.place_categories()
            }
          },
          radius_m: %Schema{type: :integer, minimum: 50, maximum: 5000},
          status: %Schema{type: :string, enum: ["active", "completed", "cancelled"]},
          snooze_until: %Schema{type: :string, format: :"date-time", nullable: true},
          completed_at: %Schema{type: :string, format: :"date-time", nullable: true},
          lock_version: %Schema{type: :integer, minimum: 1},
          inserted_at: %Schema{type: :string, format: :"date-time"},
          updated_at: %Schema{type: :string, format: :"date-time"}
        }
      },
      "ReminderResponse" => %Schema{
        title: "ReminderResponse",
        type: :object,
        required: [:reminder],
        properties: %{reminder: schema_ref("Reminder")}
      },
      "RemindersResponse" => %Schema{
        title: "RemindersResponse",
        type: :object,
        required: [:reminders],
        properties: %{reminders: %Schema{type: :array, items: schema_ref("Reminder")}}
      },
      "InterpretRequest" => %Schema{
        title: "InterpretRequest",
        type: :object,
        required: [:text],
        additionalProperties: false,
        properties: %{
          text: %Schema{
            type: :string,
            minLength: 1,
            maxLength: 500,
            description:
              "Free text, at most 500 graphemes after trimming. Line breaks (LF, CRLF or CR) and tabs " <>
                "are allowed, for a clarification as `Original: ...` followed by one or more " <>
                "`Answer: ...` lines. Other control characters, including NUL, are rejected with 422."
          },
          timezone: %Schema{
            type: :string,
            description:
              "IANA time zone, e.g. Europe/Berlin. Defaults to the user's profile time zone."
          }
        }
      },
      "PlacesCandidatesRequest" => %Schema{
        title: "PlacesCandidatesRequest",
        type: :object,
        required: [:areas, :place_categories],
        additionalProperties: false,
        properties: %{
          areas: %Schema{
            type: :array,
            minItems: 1,
            maxItems: 9,
            items: %Schema{type: :string, pattern: "^[0-9b-hjkmnp-z]{5}$"},
            description: "Unique geohash5 area keys (lowercase). Duplicates are answered once."
          },
          place_categories: %Schema{
            type: :array,
            minItems: 1,
            maxItems: 5,
            items: %Schema{
              type: :string,
              enum: [
                "grocery_store",
                "pharmacy",
                "hardware_store",
                "bank",
                "post_office",
                "fuel_station",
                "restaurant",
                "cafe",
                "electronics_store",
                "pet_store"
              ]
            }
          }
        }
      },
      "PlacesCandidatesResponse" => %Schema{
        title: "PlacesCandidatesResponse",
        type: :object,
        required: [:areas],
        properties: %{
          areas: %Schema{
            type: :array,
            description: "One entry per requested area, in request order.",
            items: %Schema{
              type: :object,
              required: [:area, :status, :places],
              properties: %{
                area: %Schema{type: :string},
                status: %Schema{type: :string, enum: ["fresh"]},
                places: %Schema{type: :array, items: schema_ref("PlaceCandidate")}
              }
            }
          }
        }
      },
      "PlaceCandidate" => %Schema{
        title: "PlaceCandidate",
        type: :object,
        required: [
          :id,
          :provider,
          :provider_place_id,
          :lat,
          :lng,
          :name,
          :categories,
          :coords_expire_at
        ],
        properties: %{
          id: %Schema{type: :string, description: "Stable id, `<provider>:<provider_place_id>`."},
          provider: %Schema{type: :string, enum: ["fixture"]},
          provider_place_id: %Schema{type: :string},
          lat: %Schema{type: :number, description: "The place's coordinates, never the user's."},
          lng: %Schema{type: :number},
          name: %Schema{type: :string},
          categories: %Schema{type: :array, items: %Schema{type: :string}},
          coords_expire_at: %Schema{
            type: :string,
            nullable: true,
            description: "Always null for the fixture provider."
          }
        }
      },
      "InterpretationResponse" => %Schema{
        title: "InterpretationResponse",
        type: :object,
        required: [:interpretation],
        properties: %{interpretation: schema_ref("Interpretation")}
      },
      "Interpretation" => %Schema{
        title: "Interpretation",
        type: :object,
        description:
          "Validated by the backend, not trusted from the model. `ready`: create-ready fields are " <>
            "set. `needs_clarification`: `clarification_question` is set and other fields are null " <>
            "unless determined.",
        required: [
          :status,
          :task,
          :trigger_type,
          :scheduled_at,
          :place_categories,
          :radius_m,
          :clarification_question
        ],
        properties: %{
          status: %Schema{type: :string, enum: ["ready", "needs_clarification"]},
          task: %Schema{type: :string, nullable: true, maxLength: 100},
          trigger_type: %Schema{type: :string, enum: ["time", "location"], nullable: true},
          scheduled_at: %Schema{type: :string, format: :"date-time", nullable: true},
          place_categories: %Schema{
            type: :array,
            items: %Schema{
              type: :string,
              enum: PingitServer.Reminders.Reminder.place_categories()
            }
          },
          radius_m: %Schema{type: :integer, minimum: 50, maximum: 5000, nullable: true},
          clarification_question: %Schema{type: :string, nullable: true, maxLength: 200}
        }
      },
      "ReminderCreateRequest" => %Schema{
        title: "ReminderCreateRequest",
        type: :object,
        required: [:task, :trigger_type],
        additionalProperties: false,
        description:
          "Time reminders need `scheduled_at` (future) and no `place_categories`. Location " <>
            "reminders need `place_categories` and no `scheduled_at`. Other keys are rejected.",
        properties: %{
          task: %Schema{type: :string, maxLength: 100},
          notes: %Schema{type: :string, maxLength: 500},
          trigger_type: %Schema{type: :string, enum: ["time", "location"]},
          scheduled_at: %Schema{type: :string, format: :"date-time"},
          place_categories: %Schema{
            type: :array,
            items: %Schema{
              type: :string,
              enum: PingitServer.Reminders.Reminder.place_categories()
            }
          },
          radius_m: %Schema{type: :integer, minimum: 50, maximum: 5000, default: 200}
        }
      },
      "ReminderUpdateRequest" => %Schema{
        title: "ReminderUpdateRequest",
        type: :object,
        required: [:lock_version],
        additionalProperties: false,
        description:
          "`lock_version` is required and must equal the stored value. Any field above may be " <>
            "changed; `status` may be `active` or `cancelled`.",
        properties: %{
          lock_version: %Schema{type: :integer, minimum: 1},
          task: %Schema{type: :string, maxLength: 100},
          notes: %Schema{type: :string, maxLength: 500, nullable: true},
          trigger_type: %Schema{type: :string, enum: ["time", "location"]},
          scheduled_at: %Schema{type: :string, format: :"date-time", nullable: true},
          place_categories: %Schema{
            type: :array,
            items: %Schema{
              type: :string,
              enum: PingitServer.Reminders.Reminder.place_categories()
            }
          },
          radius_m: %Schema{type: :integer, minimum: 50, maximum: 5000},
          status: %Schema{type: :string, enum: ["active", "cancelled"]}
        }
      },
      "ReminderSnoozeRequest" => %Schema{
        title: "ReminderSnoozeRequest",
        type: :object,
        required: [:snooze_until, :lock_version],
        additionalProperties: false,
        properties: %{
          snooze_until: %Schema{type: :string, format: :"date-time"},
          lock_version: %Schema{type: :integer, minimum: 1}
        }
      },
      "SyncResponse" => %Schema{
        title: "SyncResponse",
        type: :object,
        required: [:reminders, :cursor, :has_more, :full_resync_required],
        properties: %{
          reminders: %Schema{type: :array, items: schema_ref("SyncItem")},
          cursor: %Schema{type: :integer, minimum: 0},
          has_more: %Schema{type: :boolean},
          full_resync_required: %Schema{
            type: :boolean,
            description:
              "`true` only when the requested cursor is above the sequence head. The page is then " <>
                "empty with `cursor: 0` and `has_more: false`, and the client must restart from cursor 0."
          }
        }
      },
      "SyncItem" => %Schema{
        title: "SyncItem",
        type: :object,
        description:
          "A live reminder (the Reminder object plus `change_seq`), or a tombstone with " <>
            "`deleted: true` and only `id`, `deleted_at`, `lock_version` and `change_seq`. A " <>
            "tombstone never carries `task` or `notes`.",
        required: [:id, :change_seq],
        properties: %{
          id: %Schema{type: :string, format: :uuid},
          change_seq: %Schema{type: :integer, minimum: 1},
          deleted: %Schema{type: :boolean},
          deleted_at: %Schema{type: :string, format: :"date-time", nullable: true},
          lock_version: %Schema{type: :integer, minimum: 1}
        }
      },
      "ForgotAccepted" => %Schema{
        title: "ForgotAccepted",
        type: :object,
        required: [:status],
        properties: %{status: %Schema{type: :string, enum: ["accepted"]}}
      },
      "Health" => %Schema{
        title: "Health",
        type: :object,
        required: [:status, :service],
        properties: %{
          status: %Schema{type: :string, enum: ["ok"]},
          service: %Schema{type: :string, enum: ["PingIT"]}
        }
      }
    }
  end

  # -- Helpers -------------------------------------------------------------------------

  defp schema_ref(name), do: %Reference{"$ref": "#/components/schemas/#{name}"}
  defp response_ref(name), do: %Reference{"$ref": "#/components/responses/#{name}"}

  defp json_response(description, schema) do
    %Response{
      description: description,
      content: %{"application/json" => %MediaType{schema: schema}}
    }
  end
end
