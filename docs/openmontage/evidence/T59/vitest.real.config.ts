import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T59/verify_observability_t59.real.ts'],
    testTimeout: 120_000,
  },
})
