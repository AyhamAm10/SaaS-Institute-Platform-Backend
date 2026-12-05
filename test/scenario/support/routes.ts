import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../../src/common/decorators/public.decorator';
import { ROLES_KEY } from '../../../src/common/decorators/roles.decorator';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

export interface ScenarioEndpoint {
  method: Method;
  path: string;
  public: boolean;
  restrictedByRole: boolean;
}

const methods = new Map<RequestMethod, Method>([
  [RequestMethod.GET, 'get'],
  [RequestMethod.POST, 'post'],
  [RequestMethod.PATCH, 'patch'],
  [RequestMethod.PUT, 'put'],
  [RequestMethod.DELETE, 'delete'],
]);

function paths(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

/** Discover routes from the same controller metadata used to register the HTTP API. */
export function scenarioEndpoints(app: INestApplication): ScenarioEndpoint[] {
  const modules = app.get(ModulesContainer);
  const metadata = app.get(Reflector);
  const scanner = new MetadataScanner();
  const endpoints = new Map<string, ScenarioEndpoint>();

  for (const module of modules.values()) {
    for (const { instance, metatype } of module.controllers.values()) {
      if (!instance || !metatype) continue;
      const base = metadata.get<string | string[]>(PATH_METADATA, metatype);
      if (base === undefined) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;

      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const method = methods.get(metadata.get<RequestMethod>(METHOD_METADATA, handler));
        const sub = metadata.get<string | string[]>(PATH_METADATA, handler);
        if (!method || sub === undefined) continue;
        const targets = [handler, metatype];
        const access = {
          public: metadata.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets) ?? false,
          restrictedByRole: Boolean(metadata.getAllAndOverride<string[]>(ROLES_KEY, targets)?.length),
        };
        for (const parent of paths(base)) {
          for (const child of paths(sub)) {
            const path = `/${parent}/${child}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
            endpoints.set(`${method} ${path}`, { method, path, ...access });
          }
        }
      }
    }
  }
  return [...endpoints.values()];
}
