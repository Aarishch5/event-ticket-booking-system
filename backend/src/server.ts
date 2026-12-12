import 'dotenv/config';
import { app } from './app.js';
import { getConfig } from './config/env.js';

const { port } = getConfig();

app.listen(port, (error) => {
  if (error) {

    console.error('Failed to start server:', error.message);
    
    process.exitCode = 1;
    return;
  }

  console.log(`Server listening on port ${port}`);
});
