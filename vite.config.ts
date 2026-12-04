import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The engine the pages talk to while developing (`npm run dev` starts it).
const ENGINE = "http://127.0.0.1:4747";

export default defineConfig({
  root: fileURLToPath(new URL("./src/web", import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL("./dist/web", import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    port: 4748,
    strictPort: true,
    proxy: {
      "/api": {
        target: ENGINE,
        changeOrigin: true,
        // The engine refuses a write whose Origin is not its own address, so
        // the proxy says the address the engine knows itself by.
        configure: (proxy) => {
          proxy.on("proxyReq", (request) => request.setHeader("origin", ENGINE));
        },
      },
    },
  },
});
