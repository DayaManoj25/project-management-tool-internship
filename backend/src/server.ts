import { createApp } from './app';

// Read the port from an environment variable so Docker/hosting can choose it;
// fall back to 4000 for local development.
const PORT = Number(process.env.PORT) || 4000;

const app = createApp();

app.listen(PORT, () => {
  console.log(`TeamFlow API listening on http://localhost:${PORT}`);
});
