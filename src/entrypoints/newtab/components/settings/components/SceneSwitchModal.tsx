import {
  CURRENT_SCENE_ATOM,
} from "@/entrypoints/newtab/store";
import {
  Button,
  Input,
} from "@mantine/core";
import { useAsyncEffect } from "ahooks";
import { useAtom } from "jotai";
import { ContextModalProps } from "@mantine/modals";
import { notifications } from "@mantine/notifications";

export const SCENE_SWITCH_CONTEXT_MODAL_ID = "scene-switch-context";

export function SceneSwitchModal({
  context,
  id,
  innerProps: { originScene },
}: ContextModalProps<{
  originScene: string;
}>) {
  const [scene, setScene] = useState<string>(originScene);
  const [sceneList, setSceneList] = useState<string[]>([]);
  const [currentScene, setCurrentScene] = useAtom(CURRENT_SCENE_ATOM);

  useAsyncEffect(async () => {
    const result = await storage.snapshot("local", {
      excludeKeys: ["ico-"],
    });
    const lookupKey = "website_bookmark_list_";
    const list = Object.keys(result)
      .filter((key) => key.startsWith(lookupKey) && !key.endsWith("$"))
      .map((key) => key.substring(lookupKey.length));
    setSceneList(list);
  }, []);

  async function switchToScene(nextScene: string) {
    const value = nextScene.trim();
    if (!value) {
      notifications.show({
        color: "red",
        message: "场景不能为空",
      });
      return;
    }
    try {
      await setCurrentScene(value);
    } catch (err) {
      notifications.show({
        color: "red",
        message:
          "切换场景失败：" + (err instanceof Error ? err.message : String(err)),
      });
      return;
    }
    context.closeModal(id);
    location.reload();
  }

  function confirm() {
    void switchToScene(scene);
  }

  const activeScene = currentScene || originScene;

  return (
    <form
      className="text-[12px] p-[8px]"
      onSubmit={(e) => {
        e.preventDefault();
        confirm();
      }}
    >
      <Input
        value={scene}
        onChange={(e) => setScene(e.currentTarget.value)}
        placeholder="输入场景名称"
      />

      {sceneList.length > 0 && (
        <div className="flex flex-wrap gap-[6px] mt-[10px]">
          {sceneList.map((item) => {
            const isActive = item === activeScene;
            return (
              <Button
                key={item}
                type="button"
                size="xs"
                radius="xl"
                variant={isActive ? "filled" : "light"}
                styles={{ label: { fontWeight: "normal" } }}
                aria-pressed={isActive}
                onClick={() => void switchToScene(item)}
              >
                {item}
              </Button>
            );
          })}
        </div>
      )}

      <div className="w-full flex justify-end mt-[10px] gap-[4px]">
        <Button
          type="button"
          size="xs"
          variant="subtle"
          onClick={() => context.closeModal(id)}
        >
          取消
        </Button>
        <Button type="submit" size="xs">
          确认
        </Button>
      </div>
    </form>
  );
}
