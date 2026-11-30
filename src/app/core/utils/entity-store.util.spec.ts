import { signal } from '@angular/core';
import { applyHostEntitySlice, createEntityStore } from './entity-store.util';

interface TestItem {
  id: string;
  hostFingerprint: string;
  name: string;
  status?: string;
}

describe('entity-store.util', () => {
  it('upserts at start or end, supports mergeExisting and allowInsert=false', () => {
    const store = createEntityStore<TestItem>({ getId: x => x.id });

    store.upsert({ id: '1', hostFingerprint: 'h1', name: 'Uno' });
    store.upsert({ id: '2', hostFingerprint: 'h1', name: 'Dos' }, { insertAt: 'start' });
    expect(store.items().map(i => i.id)).toEqual(['2', '1']);

    store.upsert({ id: '1', hostFingerprint: 'h1', name: 'Uno Edit', status: 'active' }, { mergeExisting: true });
    expect(store.items().find(i => i.id === '1')).toEqual({
      id: '1',
      hostFingerprint: 'h1',
      name: 'Uno Edit',
      status: 'active'
    });

    store.upsert({ id: '3', hostFingerprint: 'h2', name: 'Tres' }, { allowInsert: false });
    expect(store.items().map(i => i.id)).toEqual(['2', '1']);
  });

  it('inserts if absent, patches by id or predicate, removes by id, and highlights on request', () => {
    const store = createEntityStore<TestItem>({ getId: x => x.id });

    expect(store.insertIfAbsent({ id: '1', hostFingerprint: 'h1', name: 'Uno' })).toBe(true);
    expect(store.insertIfAbsent({ id: '1', hostFingerprint: 'h1', name: 'Dup' })).toBe(false);
    expect(store.items()).toHaveLength(1);

    expect(store.patch('1', { status: 'inactive' })).toBe(true);
    expect(store.patch('missing', { status: 'active' })).toBe(false);
    expect(store.items()[0].status).toBe('inactive');

    store.patchWhere(i => i.hostFingerprint === 'h1', i => ({ ...i, hostFingerprint: 'h2' }));
    expect(store.items()[0].hostFingerprint).toBe('h2');

    store.upsert({ id: '2', hostFingerprint: 'h2', name: 'Dos' }, { highlight: true });
    expect(store.newIds().has('2')).toBe(true);

    store.upsert({ id: '2', hostFingerprint: 'h2', name: 'Dos v2' }, { highlight: true });
    expect(store.updatedIds().has('2')).toBe(true);

    store.remove('1');
    expect(store.items().map(i => i.id)).toEqual(['2']);
  });

  it('merges host slices preserving items from other hosts in global mode', () => {
    const store = createEntityStore<TestItem>({ getId: x => x.id });
    const activeHost = signal<string | null>(null);

    store.items.set([
      { id: 'a', hostFingerprint: 'h1', name: 'Old H1' },
      { id: 'b', hostFingerprint: 'h2', name: 'Keep H2' }
    ]);

    applyHostEntitySlice(
      store,
      [{ id: 'a2', hostFingerprint: 'h1', name: 'New H1' }],
      activeHost,
      'h1',
      x => x.hostFingerprint,
      x => x.id,
      true
    );

    expect(store.items().map(i => i.id)).toEqual(['b', 'a2']);
    expect(store.newIds().has('a2')).toBe(true);
  });
});

