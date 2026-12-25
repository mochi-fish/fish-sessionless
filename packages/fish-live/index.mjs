import { homedir } from 'node:os'
import { join } from 'node:path'
import { panelHandler, relayHandler, serve, stageHandler } from './web.mjs'
import { createServices } from './services.mjs'
import { createShow } from './show.mjs'

export const name = 'fish-live'

export function apply(ctx, config) {
  const directory = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-live')
  const services = createServices(config?.services, join(directory, 'services'))
  ctx.effect(() => () => services.close(), 'fish-live services')
  ctx.inject(['webServer', 'sessionController', 'workspaceRegistry', 'systemPrompt', 'tools', 'agents', 'llm'], inner => {
    const show = createShow(inner, config, directory)
    inner.effect(() => () => show.close(), 'fish-live')
    if (config?.port) inner.effect(() => serve(show, config.port, text => inner.logger?.(name).warn(text) ?? console.warn(text), services), 'fish-live port')
    // 舞台页给 OBS 用，OBS 登录不了 DSH，所以靠网址里的钥匙认
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/stage', auth: 'anonymous', handler: stageHandler(show) }), 'fish-live stage')
    // 弹幕姬也登录不了，同样靠钥匙认，另用一把
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/relay', auth: 'anonymous', handler: relayHandler(show) }), 'fish-live relay')
    inner.effect(() => inner.webServer.register({ kind: 'prefix', path: '/fish-live/panel', auth: 'required', handler: panelHandler(show, services, config?.port) }), 'fish-live panel')
  })
}
