import { OperationLogger } from '../OperationLogger';
import { Operation } from '../Operations';

describe('OperationLogger', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    // Mirrors the editor: the payload is serialized when the batch is sent,
    // and markSynced runs later, once the backend answers.
    const setup = () => {
        const sent: { id: string; type: string; payload: string }[][] = [];
        const batches: Operation[][] = [];
        const logger = new OperationLogger((ops) => {
            batches.push(ops);
            sent.push(ops.map((op) => ({ id: op.id, type: op.type, payload: JSON.stringify(op.payload) })));
        }, 1000);
        const ack = () => {
            const last = batches[batches.length - 1];
            logger.markSynced(last[last.length - 1].id);
        };
        return { logger, sent, ack };
    };

    it('merges consecutive inserts into one operation before it is sent', () => {
        const { logger, sent } = setup();
        logger.logTextInsert('t1', 0, 'He');
        logger.logTextInsert('t1', 2, 'llo');
        jest.advanceTimersByTime(1000);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toHaveLength(1);
        expect(JSON.parse(sent[0][0].payload)).toEqual({ offset: 0, text: 'Hello' });
    });

    it('sends text typed after a synced insert', () => {
        const { logger, sent, ack } = setup();
        logger.logTextInsert('t1', 0, 'Hello');
        jest.advanceTimersByTime(1000);
        ack();

        logger.logTextInsert('t1', 5, ' world');
        jest.advanceTimersByTime(1000);

        expect(sent).toHaveLength(2);
        expect(JSON.parse(sent[1][0].payload)).toEqual({ offset: 5, text: ' world' });
        expect(logger.getUnsynced()).toHaveLength(1);
        ack();
        expect(logger.getUnsyncedNodeKeys().size).toBe(0);
    });

    it('does not fold text typed while a batch is in flight into the sent operation', () => {
        const { logger, sent, ack } = setup();
        logger.logTextInsert('t1', 0, 'Hello');
        jest.advanceTimersByTime(1000); // batch sent, request pending
        logger.logTextInsert('t1', 5, ' world');
        ack(); // backend acknowledges the first batch

        expect(logger.getUnsyncedNodeKeys()).toEqual(new Set(['t1']));
        jest.advanceTimersByTime(1000);
        expect(sent).toHaveLength(2);
        expect(JSON.parse(sent[1][0].payload)).toEqual({ offset: 5, text: ' world' });
    });

    it('sends backspaces made after a synced delete', () => {
        const { logger, sent, ack } = setup();
        logger.logTextDelete('t1', 9, 1);
        jest.advanceTimersByTime(1000);
        ack();

        logger.logTextDelete('t1', 8, 1);
        jest.advanceTimersByTime(1000);

        expect(sent).toHaveLength(2);
        expect(JSON.parse(sent[1][0].payload)).toEqual({ offset: 8, length: 1 });
    });
});
