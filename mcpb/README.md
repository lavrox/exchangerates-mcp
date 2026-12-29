# One-click bundle for Claude Desktop (MCPB)

`manifest.json` here describes a `.mcpb` bundle that runs the local npm server `@exchangerates/mcp-server` (the same code as the hosted server) with your key from a settings box. The bundle is a build output, not stored in the repository: build it from this folder.

```bash
cd mcpb
npm install --omit=dev
npx @anthropic-ai/mcpb validate manifest.json
npx @anthropic-ai/mcpb pack . ../exchangerates-mcp-0.1.1.mcpb
```

Keep `version` in `manifest.json` and the version in `package.json` equal to the npm package version you bundle. Attach the finished `.mcpb` file to a GitHub release; users open it in Claude Desktop and enter their key.
