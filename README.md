# Super Stack

Documentation and knowledge platform with team sites, permissions, exports and
AI access. Early setup: there is no usable product yet.

## Run

    npm ci
    npm run dev        # front end only
    npm run preview    # build, then Cloudflare Pages with the API
    npm test

## Develop with Claude Code

    git clone https://github.com/jkassen18-del/superstack
    cd superstack && npm ci && claude

Run `/mcp` to sign in to Linear and Notion. First prompt:

> Read AGENTS.md and PROJECT.md, then take OFF-142 (threat model).

Planning and progress live in Linear. See `AGENTS.md` for the rules.
