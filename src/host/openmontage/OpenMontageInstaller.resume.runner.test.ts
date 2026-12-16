import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OpenMontageInstaller, type OpenMontageInstallerOptions } from './OpenMontageInstaller'

type ResumeRunnerConfig = {
  progressFile: string
  options: OpenMontageInstallerOptions
}

const rawConfig = process.env.PAIPIANGGE_OPENMONTAGE_RESUME_CONFIG

describe.skipIf(!rawConfig)('OpenMontageInstaller resume runner', () => {
  it('runs an installer job until the parent test terminates this process', async () => {
    const config = JSON.parse(rawConfig!) as ResumeRunnerConfig
    const installer = new OpenMontageInstaller(config.options)
    installer.startInstall({ confirm: true })
    const writeProgress = () => {
      const status = installer.getStatus()
      writeFileSync(config.progressFile, JSON.stringify(status), 'utf8')
    }
    writeProgress()
    const timer = setInterval(writeProgress, 100)
    try {
      const result = await installer.waitForCompletion()
      writeProgress()
      expect(result?.status).toBe('completed')
    } finally {
      clearInterval(timer)
    }
  }, 600_000)
})
