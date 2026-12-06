export interface LivenessStatus {
  status: 'ok';
  uptimeSeconds: number;
  timestamp: string;
  version: string;
}

export interface ComponentHealth {
  status: 'connected' | 'disconnected' | 'degraded';
  latencyMs?: number;
  message?: string;
}

export interface ReadinessStatus {
  status: 'ready' | 'not_ready';
  timestamp: string;
  version: string;
  components: {
    mongodb: ComponentHealth;
    redis: ComponentHealth;
  };
}
