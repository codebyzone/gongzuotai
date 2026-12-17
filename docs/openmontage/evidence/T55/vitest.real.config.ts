import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T55/verify_platform_t55.real.ts'],
    testTimeout: 180_000,
  },
})
