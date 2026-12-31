import { Flex } from "antd";
import type { ReactNode } from "react";

export const CARD_STYLES = {
  header: { padding: "8px 20px", minHeight: 44 },
  body: { padding: "4px 20px" },
};

// 卡片标题前置灰色图标并与文字居中对齐，各页面统一引用以保持标题样式一致
export function CardTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <Flex align="center" gap={8}>
      <span style={{ color: "var(--ant-color-text-tertiary)", display: "inline-flex" }}>{icon}</span>
      {children}
    </Flex>
  );
}
