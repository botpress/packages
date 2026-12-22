import { defineConfig } from 'vite'

export default defineConfig({
  test: {
    // Several tests type-check the generated code synchronously, which takes well over the default 5s on a slow machine.
    testTimeout: 60_000,
    include: ['**/*.test.ts'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,ava,babel,nyc,cypress}.config.*',
    ],
  },
})
