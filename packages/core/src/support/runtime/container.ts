export const DOCKER_MARKER_PATH = '/.dockerenv'
export const KUBERNETES_HOST_VARIABLE = 'KUBERNETES_SERVICE_HOST'

export const LOOPBACK_HOSTS: readonly string[] = ['127.0.0.1', '::1', 'localhost']

export interface ContainerProbe {
  isContainer(): boolean
}

export function createContainerProbe(
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean
): ContainerProbe {
  return {
    isContainer: () => exists(DOCKER_MARKER_PATH) || env[KUBERNETES_HOST_VARIABLE] !== undefined
  }
}

export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.includes(host)
