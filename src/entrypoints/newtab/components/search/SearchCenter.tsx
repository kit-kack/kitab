import { ActionIcon, Button, Input, Menu, Popover } from "@mantine/core";
import { useSearchResult } from "../../hooks/useSearchResult";
import { InputEventHandler, KeyboardEventHandler } from "react";
import styles from "./search.module.css";
import { useAtom } from "jotai";
import {
  INPUT_FOCUS_ATOM,
  SEARCH_ENGINE_LIST_ATOM,
  THEME_ATOM,
} from "../../store";
import { RiSearchLine } from "@remixicon/react";
import { CacheableIco } from "../CacheableIco";
import { useClickAway } from "ahooks";

export function SearchCenter() {
  const ref = useRef<HTMLDivElement>(null);
  useClickAway(() => setFocus(false), ref);

  const [search, setSearch] = useState("");
  const { result } = useSearchResult({ search });
  const [focus, setFocus] = useAtom(INPUT_FOCUS_ATOM);
  const [searchEngineList, setSearchEngineList] = useAtom(
    SEARCH_ENGINE_LIST_ATOM
  );
  const [theme] = useAtom(THEME_ATOM);
  const isComposing = useRef<boolean>(false);

  const searchEngineChooser = useMemo(() => {
    function adjustToTop(ind: number) {
      if (ind === 0) {
        return;
      }
      ref.current!.focus();
      const newEngineList = [...searchEngineList];
      const engine = newEngineList[ind];
      newEngineList.splice(ind, 1);
      newEngineList.splice(0, 0, engine);
      setSearchEngineList(newEngineList);
    }

    return (
      <Menu trigger="hover" trapFocus={false} hideDetached={false} withinPortal>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            radius="xl"
            classNames={{
              icon: focus ? "opacity-100" : "opacity-0",
            }}
          >
            <CacheableIco
              url={searchEngineList[0].url}
              key={searchEngineList[0].value}
            />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {searchEngineList.map((engine, index) => {
            return (
              <Button
                rightSection={
                  <span className="text-[#9e9e9e]">{`Alt + ${index}`}</span>
                }
                fullWidth
                justify="space-between"
                variant="subtle"
                size="xs"
                key={engine.value}
                onClick={() => adjustToTop(index)}
              >
                <div className="inline-flex items-center gap-[4px] mr-[8px]">
                  <CacheableIco url={engine.url} />
                  {engine.value}
                </div>
              </Button>
            );
          })}
        </Menu.Dropdown>
      </Menu>
    );
  }, [searchEngineList, focus]);

  const handleChange: InputEventHandler<HTMLInputElement> = (e) => {
    setSearch(e.currentTarget.value);
  };

  function redirectToWeb(index: number, keyword: string = search) {
    console.log("trigger", index);
    if (index > -1 && index < searchEngineList.length) {
      const engine = searchEngineList[index]!;
      location.href = engine.url.replace("%s", encodeURIComponent(keyword));
    }
  }

  const handleKeyDown: KeyboardEventHandler<HTMLInputElement> = (e) => {
    let index = -1;
    if (e.code === "Enter") {
      if (isComposing.current) {
        return;
      }

      // direct
      index = 0;
    } else if (e.altKey && e.code.startsWith("Digit")) {
      index = +e.code.charAt(5);
    }

    redirectToWeb(index);
  };

  const intl = useMemo(
    () =>
      new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    []
  );

  return (
    <div>
      <div className={`w-full text-center text-[40px] mb-[20px] text-[#fff]`}>
        {intl.format(new Date())}
      </div>
      <div
        ref={ref}
        onFocus={() => setFocus(true)}
        className="text-center flex items-center justify-center mb-[40px] "
      >
        <Popover
          width="target"
          trapFocus={false}
          opened={result.length > 0 && focus}
        >
          <Popover.Target>
            <Input
              placeholder={!focus ? "搜索" : void 0}
              value={search}
              onInput={handleChange}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => (isComposing.current = true)}
              onCompositionEnd={() => (isComposing.current = false)}
              onBlur={() => setFocus(true)}
              radius="xl"
              leftSection={searchEngineChooser}
              leftSectionPointerEvents={focus ? "all" : void 0}
              rightSection={
                <ActionIcon
                  variant="subtle"
                  radius="xl"
                  color={theme.search === "light" ? void 0 : "#ccc"}
                  className={focus ? "opacity-100" : "opacity-0"}
                  onClick={() => redirectToWeb(0)}
                >
                  <RiSearchLine size={16} />
                </ActionIcon>
              }
              rightSectionPointerEvents={focus ? "all" : void 0}
              classNames={{
                wrapper: `${styles["input-wrapper"]} ${
                  focus ? styles.focus : ""
                } ${styles[theme.search]}`,
                input: `${styles.input} ${focus ? styles.focus : ""} ${
                  styles[theme.search]
                }`,
              }}
            />
          </Popover.Target>

          {result.length > 0 && focus && (
            <Popover.Dropdown
              classNames={{
                dropdown: `${styles.dropdown} ${styles[theme.search]}`,
              }}
            >
              {result.map((item, index) => (
                <Button
                  variant="subtle"
                  size="xs"
                  fullWidth
                  justify="space-between"
                  className="hover:bg-[#f5f5f5] text-left!"
                  key={item + index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => redirectToWeb(0, item)}
                  styles={{
                    label: {
                      color: theme.search === "light" ? "#ffffffe6" : "#ccc",
                      fontSize: "small",
                      fontWeight: "normal",
                    },
                  }}
                >
                  {item}
                </Button>
              ))}
            </Popover.Dropdown>
          )}
        </Popover>
      </div>
    </div>
  );
}
