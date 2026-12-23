import { TestBed } from '@angular/core/testing';

import { Api } from '../core/api';
import { Job } from '../core/models';
import { QueueStore } from './queue.store';

const travail = (id: number, status: Job['status'], node_id = 1) =>
  ({ id, status, node_id, label: `t${id}`, request: { kind: 'draft', node_id } }) as unknown as Job;

describe('QueueStore', () => {
  let jobs: Job[];
  let store: QueueStore;

  beforeEach(() => {
    jobs = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Api,
          useValue: {
            jobs: async () => ({ jobs, paused: false, busy_elsewhere: false }),
            submitJob: async () => jobs[0],
          },
        },
      ],
    });
    store = TestBed.inject(QueueStore);
    store.open(1);
  });
  afterEach(() => store.close());

  it('signale un travail fini avant la première lecture de la file', async () => {
    const finis: number[] = [];
    store.onFinished((job) => finis.push(job.id));
    jobs = [travail(1, 'done')];
    await store.submit({ kind: 'draft', node_id: 1 });
    expect(finis).toEqual([1]);
    expect(store.announcement()).toContain('t1');
  });

  it('n’annonce pas les travaux déjà finis à l’ouverture', async () => {
    const finis: number[] = [];
    store.onFinished((job) => finis.push(job.id));
    jobs = [travail(1, 'done')];
    store.open(1);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r));
    expect(finis).toEqual([]);
  });

  it('ne propose de relancer que le dernier essai, s’il a échoué', async () => {
    jobs = [travail(3, 'done', 1), travail(2, 'failed', 1), travail(4, 'interrupted', 2)];
    await store.submit({ kind: 'draft', node_id: 1 });
    expect(store.unfinished().map((j) => j.id)).toEqual([4]);
  });
});
