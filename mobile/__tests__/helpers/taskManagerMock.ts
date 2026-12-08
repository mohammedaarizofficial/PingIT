/** A stand-in for expo-task-manager: records defined tasks so a test can invoke a task body directly. */
export const taskHandlers = new Map<string, (body: unknown) => Promise<unknown>>();

export const taskManagerMock = {
  defineTask: jest.fn((name: string, handler: (body: unknown) => Promise<unknown>) => {
    taskHandlers.set(name, handler);
  }),
  isTaskDefined: jest.fn((name: string) => taskHandlers.has(name)),
};
