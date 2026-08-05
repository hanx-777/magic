import { describe, expect, it } from "vitest";
import {
  codeRunnerText,
  hintLevelForSubmission,
  visiblePublicTestCases,
} from "@/components/code-judge/PyodideRunner";
import type { CodeConfig } from "@/lib/types/widgets";

describe("code runner Chinese UI", () => {
  it("uses Chinese action, verdict and hint labels", () => {
    expect(codeRunnerText.run).toBe("运行代码");
    expect(codeRunnerText.running).toBe("运行中…");
    expect(codeRunnerText.verdict.AC).toBe("通过");
    expect(codeRunnerText.verdict.WA).toBe("答案错误");
    expect(codeRunnerText.hintButton(2, 3)).toBe("查看第 2/3 层提示");
    expect(hintLevelForSubmission(3)).toBe(3);
    expect(hintLevelForSubmission(-1)).toBe(0);
  });

  it("shows only public tests before running", () => {
    const exercise: CodeConfig = {
      type: "code",
      language: "python",
      description: "实现 add",
      starterCode: "",
      hints: [],
      solution: "",
      testCases: [
        { id: "public", input: "print(add(1, 2))", expected: "3" },
        {
          id: "hidden",
          input: "print(add(-1, 1))",
          expected: "0",
          isHidden: true,
        },
      ],
    };

    expect(visiblePublicTestCases(exercise)).toEqual([
      { id: "public", input: "print(add(1, 2))", expected: "3" },
    ]);
  });
});
