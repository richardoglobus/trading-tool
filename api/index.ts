import { createApp } from "../server/_core/index.js";

// Vercel handles /api/* here; the React bundle is served from dist/public.
const { app } = createApp({ serveFrontend: false });

export default app;
