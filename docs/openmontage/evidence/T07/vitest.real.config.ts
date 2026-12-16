import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T07/verify_engine_manager.real.ts'],
    testTimeout: 30_000,
  },
})
