import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.live.ts', 'tests/live.*.ts'], testTimeout: 90000 } });
