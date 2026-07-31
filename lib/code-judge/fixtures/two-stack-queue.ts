import type { CodeConfig } from '@/lib/types/widgets';

/**
 * "两个栈实现队列" (implement a queue using two stacks) — the exercise used
 * to prove the judge end-to-end (Phase 2) and later as MAGIC's first
 * published knowledge point (Phase 4/5). There is no upstream source for
 * this exercise: `magic/skills/computer_science/knowledge_base/sources/
 * 08_problem_bank.md` only has a one-line problem statement, no starter
 * code, solution, or test cases — this is authored fresh.
 */
export const TWO_STACK_QUEUE_EXERCISE: CodeConfig = {
  type: 'code',
  language: 'python',
  description:
    '用两个栈实现一个队列，支持 push（入队）、pop（出队）、peek（查看队首）、empty（判空）四个操作。',
  starterCode: `class MyQueue:
    def __init__(self):
        self.stack_in = []
        self.stack_out = []

    def push(self, x):
        pass

    def pop(self):
        pass

    def peek(self):
        pass

    def empty(self):
        pass
`,
  testCases: [
    {
      id: 'basic-order',
      description: '先进先出：push 两个元素，pop 出来的顺序应与 push 顺序一致',
      input: `q = MyQueue()
q.push(1)
q.push(2)
print(q.pop())
print(q.pop())
`,
      expected: '1\n2',
    },
    {
      id: 'peek-does-not-remove',
      description: 'peek 只查看不移除',
      input: `q = MyQueue()
q.push(5)
q.push(6)
print(q.peek())
print(q.pop())
print(q.peek())
`,
      expected: '5\n5\n6',
    },
    {
      id: 'empty-check',
      description: 'empty 在各阶段应正确反映队列状态',
      input: `q = MyQueue()
print(q.empty())
q.push(10)
print(q.empty())
q.pop()
print(q.empty())
`,
      expected: 'True\nFalse\nTrue',
    },
    {
      id: 'interleaved',
      description: '交替 push/pop 时仍需保持先进先出（覆盖"倒栈"边界情况）',
      isHidden: true,
      input: `q = MyQueue()
q.push(1)
q.push(2)
print(q.pop())
q.push(3)
print(q.pop())
print(q.pop())
`,
      expected: '1\n2\n3',
    },
  ],
  hints: [
    '用两个栈：一个只负责接收 push 的新元素，另一个只负责被 pop/peek 读取。',
    '只有当"输出栈"为空时，才把"输入栈"里的元素全部倒过去——这样才能保证先进先出的顺序，而不是每次 pop 都倒栈。',
    'pop 和 peek 可以共用同一段"倒栈"逻辑，避免重复代码：peek 负责倒栈并返回栈顶，pop 调用 peek 后再弹出。',
  ],
  solution: `class MyQueue:
    def __init__(self):
        self.stack_in = []
        self.stack_out = []

    def push(self, x):
        self.stack_in.append(x)

    def _transfer_if_needed(self):
        if not self.stack_out:
            while self.stack_in:
                self.stack_out.append(self.stack_in.pop())

    def pop(self):
        self._transfer_if_needed()
        return self.stack_out.pop()

    def peek(self):
        self._transfer_if_needed()
        return self.stack_out[-1]

    def empty(self):
        return not self.stack_in and not self.stack_out
`,
};
