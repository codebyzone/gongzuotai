import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T54/verify_real_render.real.ts'],
    testTimeout: 180_000,
  },
})
