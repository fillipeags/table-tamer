import { useEffect, useMemo, useState } from 'react';
import { bridge } from '../bridge';
import type { Schema } from '../generated/Schema';
import { linkedTable } from '../lib/values';
import { notify, type Session } from './store';

export interface Link {
  /** The table that has the column. */
  from: string;
  column: string;
  to: string;
}

const AT_ONCE = 6;

/** The schemas of every table, or null while they load. */
export function useSchemas({ device, online, tables, version }: Session): Schema[] | null {
  const names = JSON.stringify(tables.map((table) => table.name));
  const [loaded, setLoaded] = useState<{ of: string; schemas: Schema[] } | null>(null);
  const of = `${device.id} ${names}`;
  // Each refresh tries again, but only until it works
  const attempt = loaded?.of === of ? null : version;
  useEffect(() => {
    if (!online || attempt === null) return;
    let isCurrent = true;
    const queue: string[] = JSON.parse(names);
    const order = new Map(queue.map((name, index) => [name, index]));
    const schemas: Schema[] = [];
    const work = async () => {
      for (let name = queue.shift(); name !== undefined && isCurrent; name = queue.shift()) {
        const schema = await bridge.schema(device.id, name);
        schemas[order.get(name)!] = schema;
      }
    };
    Promise.all(Array.from({ length: AT_ONCE }, work)).then(
      () => isCurrent && setLoaded({ of, schemas }),
      (error: unknown) => isCurrent && notify(String(error), true),
    );
    return () => {
      isCurrent = false;
    };
  }, [device.id, online, names, of, attempt]);
  return loaded?.schemas ?? null;
}

export function findLinks(schemas: Schema[]): Link[] {
  const tables = schemas.map((schema) => schema.tableName);
  return schemas.flatMap((schema) =>
    schema.columns.flatMap(({ name }) => {
      const to = linkedTable(name, tables);
      return to ? [{ from: schema.tableName, column: name, to }] : [];
    }),
  );
}

export function useLinks(schemas: Schema[] | null): Link[] | null {
  return useMemo(() => (schemas ? findLinks(schemas) : null), [schemas]);
}

export interface RelatedTable extends Link {
  count: number;
}

/** The tables with records that point to this one, or null while they are counted. */
export function useRelated(session: Session, links: Link[] | null, table: string, id: string | null) {
  const { device, online, version } = session;
  const incoming = links && JSON.stringify(id === null ? [] : links.filter((link) => link.to === table));
  const [related, setRelated] = useState<{ of: string; tables: RelatedTable[] } | null>(null);
  const of = `${table}\n${id}`;
  useEffect(() => {
    if (!online || incoming === null) return;
    let isCurrent = true;
    const count = async (link: Link): Promise<RelatedTable> => {
      const filters = [{ column: link.column, op: 'equals' as const, value: id }];
      const { total } = await bridge.page(device.id, { table: link.from, offset: 0, limit: 1, sort: null, filters });
      return { ...link, count: total };
    };
    Promise.all((JSON.parse(incoming) as Link[]).map(count)).then(
      (tables) => isCurrent && setRelated({ of, tables }),
      (error: unknown) => isCurrent && notify(String(error), true),
    );
    return () => {
      isCurrent = false;
    };
  }, [device.id, online, version, incoming, id, of]);
  return related?.of === of ? related.tables : null;
}
