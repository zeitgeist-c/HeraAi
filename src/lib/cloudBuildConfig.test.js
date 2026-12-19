import { describe, expect, it } from 'vitest'

import { evaluateCloudBuildConfig } from './cloudBuildConfig'

const FULL_ENV = {
  VITE_FIREBASE_API_KEY: 'test-api-key',
  VITE_FIREBASE_PROJECT_ID: 'test-project',
  VITE_FIREBASE_APP_ID: '1:2:web:3',
  VITE_GOOGLE_OAUTH_CLIENT_ID: 'client.apps.googleusercontent.com',
}

describe('cloudBuildConfig', () => {
  it('tüm değerler varken bulut ve Google girişi yapılandırılmış sayılır', () => {
    expect(evaluateCloudBuildConfig(FULL_ENV)).toEqual({
      firebaseConfigured: true,
      googleOAuthConfigured: true,
      missing: [],
    })
  })

  it('temiz ödeme ağacındaki 1.12.14 durumu: hiçbiri yoksa ikisi de yapılandırılmamış sayılır', () => {
    expect(evaluateCloudBuildConfig({})).toEqual({
      firebaseConfigured: false,
      googleOAuthConfigured: false,
      missing: [
        'VITE_FIREBASE_API_KEY',
        'VITE_FIREBASE_PROJECT_ID',
        'VITE_FIREBASE_APP_ID',
        'VITE_GOOGLE_OAUTH_CLIENT_ID',
      ],
    })
    expect(evaluateCloudBuildConfig()).toEqual(evaluateCloudBuildConfig({}))
  })

  it('zorunlu Firebase alanlarından biri eksikse firebaseConfigured false olur', () => {
    for (const name of ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID']) {
      const result = evaluateCloudBuildConfig({ ...FULL_ENV, [name]: '' })
      expect(result.firebaseConfigured).toBe(false)
      expect(result.googleOAuthConfigured).toBe(true)
      expect(result.missing).toEqual([name])
    }
  })

  it('yalnız OAuth istemci kimliği eksikse Google girişi yapılandırılmamış sayılır', () => {
    const result = evaluateCloudBuildConfig({ ...FULL_ENV, VITE_GOOGLE_OAUTH_CLIENT_ID: '' })

    expect(result.firebaseConfigured).toBe(true)
    expect(result.googleOAuthConfigured).toBe(false)
    expect(result.missing).toEqual(['VITE_GOOGLE_OAUTH_CLIENT_ID'])
  })

  it('yalnız boşluk içeren değerler eksik sayılır', () => {
    const result = evaluateCloudBuildConfig({ ...FULL_ENV, VITE_FIREBASE_API_KEY: '   ' })

    expect(result.firebaseConfigured).toBe(false)
    expect(result.missing).toEqual(['VITE_FIREBASE_API_KEY'])
  })
})
