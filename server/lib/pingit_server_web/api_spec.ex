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

  @error_codes ~w(unauthorized not_found validation_failed rate_limited service_unavailable bad_request internal_error)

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
      "/api/v1/me" => %PathItem{get: me_op(), patch: me_update_op()}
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
      summary: "Revoke the current session",
      description:
        "Revokes only the presented bearer token. `X-Device-Id` is not required. " <>
          "A repeated call with the same token returns 401.",
      security: [%{"bearerAuth" => []}],
      responses: %{
        204 => %Response{description: "Session revoked. No response body."},
        401 => response_ref("Unauthorized")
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
              "Case-insensitive. Required on `GET /api/v1/me` and `PATCH /api/v1/me` only.",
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
