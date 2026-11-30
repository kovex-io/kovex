import { defineConfig } from 'prisma/config'
import { todoEnvironment } from './src/config.ts'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: todoEnvironment(process.env).DATABASE_URL }
})
