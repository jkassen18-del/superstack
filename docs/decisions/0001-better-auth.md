# 0001 Better Auth for sign-in

Status: proposed, 24 December 2026. Built and measured in OFF-145 on 25 December
2026.

MFA and passkeys are needed at no cost. Clerk's free plan has neither. Better
Auth is open source with two-factor, passkey and SSO plugins.

## How it is used

- **Passkeys only.** There is no password, so there is nothing to guess, leak or
  hash. The device must check a PIN, fingerprint or face, so one passkey is
  already two factors. A code from an authenticator app would only add to a
  password, so it is left out.
- **By invitation.** An invitation is for one email address, works once and ends
  after seven days, or when its admin loses the role. The first admin needs the
  setup secret of the site and can be made only while there is no account.
- **Recovery.** Eight single-use codes, or a reset link from an admin that lasts
  one day. Both only allow registering a new passkey. That removes the old
  passkeys, ends every session and every other code and open link, and leaves an
  audit entry and a notice. The person then makes new codes. Disabling an account
  ends its codes and links too. Both also end the unused invitations and reset
  links that the account made as an admin, and so does losing the role. Every
  change that a signed-in person makes, of content, roles, accounts or sign-in,
  first looks for their session in the same transaction, and is undone without
  it. A new session stays only while its passkey exists. So a request that is
  still running when a reset finishes changes nothing, and answers that the person
  must sign in. A read that had already begun can still finish. What was changed before
  the reset stays, such as another admin: check the audit log after resetting an
  admin who may have been taken over.
- **Allow-list.** Five Better Auth addresses can be reached. All others answer
  404, so an upgrade cannot open a new way in.
- **Our own storage adapter.** The account, its passkey and the used invitation
  are written in one transaction. The adapter refuses to create an account.
- **Sessions** are rows in the database. They end after seven days without use,
  and at once when an account is disabled. Adding a passkey, making codes,
  inviting people, changing accounts, appointing a team owner and transferring a
  page need a sign-in from the last ten minutes. Removing a passkey ends the
  other sessions.
- **Limits** count attempts for each network in the database, under a keyed hash.
  For sign-in only failures count: 60 in ten minutes. Passkey options have their
  own limit of 200 and are refused to other sites. Signing out has no limit.

## Measured

Processor time on a development machine, median of 60: 4.0 ms to sign in, 2.2 ms
for a challenge, 1.4 ms to read a session. The first requests of a new Worker
took 5 to 25 ms. The free limit is 10 ms, so check this after the first
deployment. The Worker is 390 KiB compressed.

## Not included

- Email: an admin copies the link and sends it.
- Single sign-on (OFF-154). Better Auth has a plugin for it. Accounts must be
  linked by issuer and subject, not by email address (T16).
