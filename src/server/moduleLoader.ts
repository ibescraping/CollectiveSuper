/**
 * Server-Side Lightweight Module Loader & Lifecycle Manager
 * Keeps the core server shell minimal, lazily initializes heavier subsystems,
 * and tracks module memory footprints and idle states.
 */

export type ModuleLifecycleState =
  | 'REGISTERED'
  | 'INITIALIZING'
  | 'ACTIVE'
  | 'IDLE'
  | 'UNLOADED'
  | 'ERROR';

export interface PlatformModuleDescriptor {
  id: string;
  name: string;
  category: 'core' | 'intelligence' | 'security' | 'storage' | 'eval';
  version: string;
  dependencies: string[];
  lazy: boolean;
  state: ModuleLifecycleState;
  lastAccessedAt: string | null;
  accessCount: number;
  memoryEstimateKb: number;
  error?: string | null;
}

class ModuleManager {
  private modules: Map<string, PlatformModuleDescriptor> = new Map();
  private instances: Map<string, any> = new Map();

  constructor() {
    this.registerModules();
  }

  private registerModules(): void {
    const registry: Omit<PlatformModuleDescriptor, 'state' | 'lastAccessedAt' | 'accessCount'>[] = [
      {
        id: 'mod:project-brain',
        name: 'Project Brain Repository',
        category: 'storage',
        version: '1.0.0',
        dependencies: ['node:sqlite'],
        lazy: true,
        memoryEstimateKb: 1200
      },
      {
        id: 'mod:unified-registry',
        name: 'Unified Capability Registry',
        category: 'core',
        version: '1.0.0',
        dependencies: [],
        lazy: false,
        memoryEstimateKb: 800
      },
      {
        id: 'mod:provider-adapters',
        name: 'Multi-Provider Universal Adapters',
        category: 'intelligence',
        version: '1.0.0',
        dependencies: ['@google/genai'],
        lazy: true,
        memoryEstimateKb: 2500
      },
      {
        id: 'mod:benchmark-lab',
        name: 'Benchmark & Evaluation Lab',
        category: 'eval',
        version: '1.0.0',
        dependencies: ['node:sqlite'],
        lazy: true,
        memoryEstimateKb: 1500
      },
      {
        id: 'mod:portability-engine',
        name: 'Cryptographic Portability Engine',
        category: 'security',
        version: '1.0.0',
        dependencies: ['crypto'],
        lazy: true,
        memoryEstimateKb: 600
      },
      {
        id: 'mod:blackout-research-lab',
        name: 'Project Blackout 3-Agent Laboratory',
        category: 'security',
        version: '2.0.0',
        dependencies: ['node:sqlite'],
        lazy: true,
        memoryEstimateKb: 3200
      },
      {
        id: 'mod:chief-engineer-bridge',
        name: 'Chief Engineer Control Bridge',
        category: 'core',
        version: '1.0.0',
        dependencies: ['node:sqlite'],
        lazy: false,
        memoryEstimateKb: 2100
      }
    ];

    for (const m of registry) {
      this.modules.set(m.id, {
        ...m,
        state: m.lazy ? 'REGISTERED' : 'ACTIVE',
        lastAccessedAt: m.lazy ? null : new Date().toISOString(),
        accessCount: m.lazy ? 0 : 1
      });
    }
  }

  listModules(): PlatformModuleDescriptor[] {
    return Array.from(this.modules.values());
  }

  getModule(id: string): PlatformModuleDescriptor | null {
    return this.modules.get(id) || null;
  }

  markModuleAccessed(id: string): void {
    const mod = this.modules.get(id);
    if (mod) {
      mod.lastAccessedAt = new Date().toISOString();
      mod.accessCount += 1;
      if (mod.state === 'REGISTERED' || mod.state === 'IDLE') {
        mod.state = 'ACTIVE';
      }
    }
  }

  unloadIdleModules(maxIdleMinutes: number = 30): { unloaded: string[] } {
    const unloaded: string[] = [];
    const thresholdMs = Date.now() - (maxIdleMinutes * 60 * 1000);

    for (const [id, mod] of this.modules.entries()) {
      if (mod.lazy && mod.state === 'ACTIVE' && mod.lastAccessedAt) {
        const lastAccessMs = Date.parse(mod.lastAccessedAt);
        if (lastAccessMs < thresholdMs) {
          mod.state = 'IDLE';
          this.instances.delete(id);
          unloaded.push(id);
        }
      }
    }

    return { unloaded };
  }

  getMemorySummary(): {
    totalRegisteredModules: number;
    activeModulesCount: number;
    idleModulesCount: number;
    estimatedTotalMemoryKb: number;
  } {
    let totalMem = 0;
    let active = 0;
    let idle = 0;

    for (const mod of this.modules.values()) {
      if (mod.state === 'ACTIVE') {
        active++;
        totalMem += mod.memoryEstimateKb;
      } else if (mod.state === 'IDLE') {
        idle++;
      }
    }

    return {
      totalRegisteredModules: this.modules.size,
      activeModulesCount: active,
      idleModulesCount: idle,
      estimatedTotalMemoryKb: totalMem
    };
  }
}

export const moduleLoader = new ModuleManager();
