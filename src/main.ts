import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Configure global validation for the API.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  //Enable CORS here to allow Next.js (port 8000) to call it.
  app.enableCors({
  // Allow all dev ports (3000, 8001, etc.) to send requests to the backend.
  origin: true, 
  
  // Add OPTIONS support for Preflight Request checks.
  methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', 
  
  // Allow sending cookies or tokens via the Auth Header.
  credentials: true, 
  
  // MANDATORY: Declare the headers allowed to be sent
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With'],
});

  await app.listen(8000); 
}
bootstrap();
