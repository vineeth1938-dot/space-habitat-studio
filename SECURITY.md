# Security policy

## Report privately

Do not put API keys, tokens, private endpoints, personal workspace exports or exploitable vulnerability details in public issues or pull requests.

Use **Security → Advisories → Report a vulnerability**:

https://github.com/vineeth1938-dot/space-habitat-studio/security/advisories/new

Include the affected commit, reproduction steps, observed impact and a minimal example with secrets removed. No response-time or bounty commitment is implied.

If a credential has already been exposed, revoke/rotate it with its provider. Removing it from the latest file alone does not remove it from Git history.

## Application configuration

- Keep Adaption credentials on the Express server and in local/host-managed environment settings.
- Never prefix a secret with `VITE_`; those values can enter browser bundles.
- Configure CORS for intended frontend origins and retain request limits, timeouts and budget controls.
- GitHub Pages serves a static frontend and is not a private API or model host.
- Check `.env.example` for placeholders; never commit a populated `.env`, model checkpoint, recovery archive or sensitive local database.

## Scope

Security reports concern the current application and supported deployment configuration. Engineering/resource study results and AI suggestions are not operational spacecraft commands or flight-safety certification. Report defects in those calculations as reproducible correctness issues, with their source assumptions, as well as reporting any exploitable security impact privately.
