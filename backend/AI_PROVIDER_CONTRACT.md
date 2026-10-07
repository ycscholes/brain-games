# Custom-pet image provider contract

The backend calls one configured HTTPS endpoint with a fixed JSON request and a server-only bearer credential. The endpoint must return a JSON object whose `images` map contains exactly the requested mood keys; each value is base64 for a fully decodable 768 by 768 RGBA PNG. It must not redirect the request. AI-provider and WeChat-auth HTTP clients do not inherit proxy settings from the process environment; configure network routing at the service or host level and allow direct egress to the configured provider and WeChat endpoint.

The worker asks for one mood per request. It sends `jobId`, `candidateVersion`, and a deterministic `idempotencyKey` in the JSON body, and repeats that key in the `Idempotency-Key` header. The key is stable for the same job, candidate version, and mood. A provider used in production must deduplicate work and billing by this key and return the same result for retries. This lets a restarted worker retry a request whose response was lost before its image reached durable storage.

Exactly-once external billing depends on the provider honoring this idempotency contract. The backend persists task state, image checksums, candidate files, and worker leases in PostgreSQL, but it cannot guarantee exactly-once provider billing by itself across a process crash and an ambiguous network response.

Configure `AI_PROVIDER_URL` and `AI_PROVIDER_TOKEN` together. With either setting missing, chargeable create, submit, and reroll actions return a clear service-unavailable error, and the worker does not start generation or reserve points. Existing imported assets remain available through their owner-scoped signed URLs.

Restored CloudBase task documents are never replayed automatically for image generation. The worker processes generation only on tasks carrying the new backend-managed marker, which is written for a new upload intent or an explicit reroll request; file cleanup remains allowed for restored tasks.
