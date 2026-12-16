import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['docs/openmontage/evidence/T08/verify_installer.real.ts'],
    testTimeout: 900_000,
  },
})
