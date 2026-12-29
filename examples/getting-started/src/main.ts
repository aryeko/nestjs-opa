import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);

// Stands in for your authentication, which must set `request.user`. Never trust such a header in a real app.
app.use((request: { headers: Record<string, string>; user?: { id: string } }, _response: unknown, next: () => void) => {
  const id = request.headers['x-user'];
  if (id) request.user = { id };
  next();
});

app.enableShutdownHooks();
await app.listen(3000);
