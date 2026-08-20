# Mail event worker boundary

IMAP IDLE does not belong in a short-lived route handler. Production real-time delivery should run as a separate Node.js worker that:

1. leases an encrypted session reference (never a browser cookie or plaintext credential),
2. keeps a bounded number of Dovecot IDLE connections,
3. reconnects with exponential backoff and jitter,
4. publishes only mailbox deltas to Redis,
5. lets the Next.js process fan those deltas out over SSE, with polling fallback.

The worker is deliberately not enabled before the real Dovecot limits, user count, proxy topology, and idle timeout are confirmed.
