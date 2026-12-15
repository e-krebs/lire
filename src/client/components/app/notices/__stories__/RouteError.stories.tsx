import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ApiError } from "client/api/client";
import { RouteError } from "client/components/app/notices/RouteError";

const meta = {
  title: "App/Notices/RouteError",
  component: RouteError,
  parameters: { layout: "fullscreen" },
  args: {
    error: new Error("Storybook fake error"),
    reset: fn(),
  },
  argTypes: {
    reset: { control: false },
    error: { control: false },
  },
} satisfies Meta<typeof RouteError>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const FromApiError: Story = {
  args: {
    error: new ApiError({
      status: 500,
      code: "http",
      requestId: "6f1c2a3e-0000-4000-8000-000000000000",
    }),
  },
};
