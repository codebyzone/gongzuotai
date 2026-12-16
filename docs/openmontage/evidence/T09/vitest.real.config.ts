import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T09/verify_bridge.real.ts'],
    testTimeout: 900_000,
  },
})
