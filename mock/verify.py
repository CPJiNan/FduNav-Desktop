"""Run the mock UI in Chromium. Set CHROME_PATH when Chrome is outside the standard search path."""

import asyncio
import os
from pathlib import Path
import shutil
import sys
from playwright.async_api import async_playwright

root = Path(__file__).resolve().parents[1]
desktop = (root / "electron.vite.config.ts").exists()
sizes = [320, 393, 768, 1024, 1366, 1540]
pages = ["dashboard", "daily", "notices", "chat", "mail", "calendar", "todos"]
settings = [
    "general",
    "daily",
    "notifications",
    "account",
    "messages",
    "sources",
    "llm",
    "research",
    "mail",
    "plugins",
    "about",
]
routes = ["page." + name for name in pages] + ["settings." + name for name in settings]
scenes = [
    "normal",
    "packed",
    "upcoming",
    "ongoing",
    "tomorrow",
    "done",
    "empty",
    "loading",
    "error",
    "partial",
    "long",
    "busy",
    "login",
    "expired",
    "setup",
]


async def run():
    async with async_playwright() as pw:
        chrome = (
            os.environ.get("CHROME_PATH")
            or shutil.which("chromium")
            or shutil.which("google-chrome")
        )
        if not chrome and Path("/opt/google/chrome/chrome").exists():
            chrome = "/opt/google/chrome/chrome"
        browser = await pw.chromium.launch(executable_path=chrome)
        path = (root / "mock/dist/index.html").as_uri()
        errors = []

        async def new_page(width):
            p = await browser.new_page(viewport={"width": width, "height": 864})
            p.set_default_timeout(7000)
            p.on("pageerror", lambda e: errors.append(str(e)[:250]))
            return p

        async def open_preview(p, route, state="normal", theme="light"):
            await p.goto("about:blank")
            await p.goto(
                path
                + "#size=auto&route="
                + route
                + "&state="
                + state
                + "&theme="
                + theme
            )
            frame = p.frames[1]
            await frame.locator(".app-rail").wait_for()
            await frame.wait_for_timeout(300)
            return frame

        p = await new_page(1200 if desktop else 393)
        f = await open_preview(p, "page.dashboard", "packed")
        assert await f.locator(".agenda-row").count() == 7
        assert await f.locator(".window-controls").count() == int(desktop)
        assert await f.locator(".dashboard-count").count() == 2
        assert not await f.get_by_text("126.50", exact=True).count()
        await f.get_by_role("button", name="显示余额").click()
        await f.get_by_text("126.50", exact=True).wait_for()
        await f.get_by_role("button", name="隐藏余额").click()
        assert not await f.get_by_text("126.50", exact=True).count()
        for w in sizes:
            await p.set_viewport_size({"width": w, "height": 912})
            await p.wait_for_timeout(100)
            geometry = await f.evaluate("""()=>{
                const h=document.querySelector('.dashboard-header').getBoundingClientRect()
                const rail=document.querySelector('.app-rail').getBoundingClientRect()
                const main=document.querySelector('.main-content')
                const grid=document.querySelector('.dashboard-grid').getBoundingClientRect()
                if (innerWidth >= 840) {
                    return [h.left-grid.left,h.right-grid.right,main.scrollWidth-main.clientWidth,
                            innerHeight-rail.bottom,rail.right-main.getBoundingClientRect().left,h.left-rail.right]
                }
                return [h.left,h.right-innerWidth,main.scrollWidth-main.clientWidth,innerHeight-rail.bottom]
            }""")
            if w >= 840:
                assert abs(geometry[4]) <= 1 and geometry[5] > 0, geometry
                assert await f.locator(".desktop-pages button").count() == 7
                for group in [".desktop-pages", ".desktop-tools"]:
                    assert await f.locator(group).is_visible()
            else:
                assert await f.locator(".campus-tabs").is_visible()
            assert all(abs(v) <= 1 for v in geometry[:3]) and 0 <= geometry[3] < 50, (
                w,
                geometry,
            )
        await p.set_viewport_size({"width": 1100, "height": 890})
        await f.get_by_role("button", name="编辑小组件", exact=True).click()
        handle = f.get_by_role("button", name="调整今日安排尺寸")
        await handle.scroll_into_view_if_needed()
        await p.wait_for_timeout(400)
        target = await handle.bounding_box()
        before = await f.locator(".dashboard-agenda").bounding_box()
        x, y = target["x"] + target["width"] / 2, target["y"] + target["height"] / 2
        await p.mouse.move(x, y)
        await p.mouse.down()
        await p.mouse.move(x, y - 48, steps=8)
        await p.mouse.up()
        await p.wait_for_timeout(400)
        after = await f.locator(".dashboard-agenda").bounding_box()
        assert abs(before["height"] - after["height"] - 48) <= 1, (before, after)
        await f.get_by_role("button", name="撤销上一步").click()
        await p.wait_for_timeout(350)
        await handle.click()
        box = f.locator(".size-sheet[open]")
        await box.get_by_text("整行", exact=True).click()
        await box.get_by_label("高度（px）").fill("166")
        await box.get_by_text("应用", exact=True).click()
        await box.wait_for(state="hidden")
        await p.wait_for_timeout(400)
        rect = await f.locator(".dashboard-agenda").bounding_box()
        grid = await f.locator(".dashboard-grid").bounding_box()
        assert rect["height"] == 166 and abs(rect["width"] - grid["width"]) <= 1, rect
        await f.get_by_role("button", name="撤销上一步").click()
        await handle.click()
        await box.get_by_label("宽度（px）").fill("410")
        await box.get_by_text("应用", exact=True).click()
        await box.wait_for(state="hidden")
        await p.wait_for_timeout(400)
        custom = await f.locator(".dashboard-agenda").bounding_box()
        assert custom["width"] == 410, custom
        await f.get_by_role("button", name="撤销上一步").click()
        await f.get_by_role("button", name="预览首页").click()
        await f.locator(".dashboard-widget-editor").first.wait_for(state="detached")
        await f.get_by_role("button", name="继续编辑").click()
        await f.get_by_role("button", name="添加小组件与排序").click()
        await f.get_by_role("button", name="点按排序").click()
        await f.get_by_role("button", name="上移待办事项").click()
        await f.get_by_role("button", name="关闭小组件面板").click()
        await f.locator(".widget-sheet[open]").wait_for(state="hidden")
        await f.get_by_role("button", name="撤销上一步").click()
        await f.locator(".editor-done").click()
        await f.evaluate("window.open = url => {window.bookingTarget = url}")
        await f.locator(".library-reserve").click()
        assert await f.evaluate("window.bookingTarget") == "https://libsrs.fudan.edu.cn/h5/index.html#/home"
        await f.locator(".library-toggle").click()
        await f.locator(".library-toggle").click()
        await p.wait_for_timeout(300)
        assert await f.locator(".library-breakdown").evaluate("e=>e.offsetHeight===0")
        for i, kind in enumerate(["clear", "rain", "rain", "overcast", "snow"]):
            await f.locator(".forecast-days button").nth(i).click()
            await f.locator(".sky[data-sky=" + kind + "]").wait_for()
        await f.locator(".campus-switch button").nth(1).click()
        assert (
            await f.locator(".forecast-days button").first.get_attribute("aria-pressed")
            == "true"
        )
        await p.set_viewport_size({"width": 393, "height": 920})
        trigger = f.get_by_role("button", name="更多功能", exact=True)
        origin = await trigger.bounding_box()
        await trigger.click()
        sheet = f.locator(".more-sheet[open]")
        await sheet.wait_for()
        close = sheet.get_by_role("button", name="关闭", exact=True)
        assert await close.bounding_box() == origin
        await close.click()
        await sheet.wait_for(state="hidden")
        await trigger.click()
        await p.keyboard.press("Escape")
        await sheet.wait_for(state="hidden")
        await trigger.click()
        await sheet.locator(".tool-services button").filter(has_text="日历").click()
        await sheet.wait_for(state="hidden")
        await f.locator(".calendar-page").wait_for()
        f = await open_preview(p, "page.daily")
        for name in ["待办", "待确认", "已完成", "日程", "全部"]:
            await f.locator(".daily-filter").filter(has_text=name).first.click()
            assert await f.locator(".daily-results .daily-list").count() == 1
        await f.locator(".daily-history-select").click()
        await f.locator(".daily-history-options button").nth(1).click()
        await f.locator(".daily-title-line h1").get_by_text("历史日报").wait_for()
        await f.locator(".daily-history-select").click()
        await f.locator(".daily-history-options button").first.click()
        for how in ["cancel", "escape", "save"]:
            await (
                f.locator(".daily-row .daily-action-btn")
                .filter(has_text="编辑")
                .first.click()
            )
            dialog = f.locator(".todo-panel")
            await dialog.wait_for()
            assert not await f.locator(".app-rail").is_visible()
            if how == "escape":
                await p.keyboard.press("Escape")
            else:
                await dialog.get_by_role(
                    "button", name="取消" if how == "cancel" else "保存"
                ).click()
            await dialog.wait_for(state="detached")
            assert not await f.locator("dialog[data-motion-copy]").count()
        await f.locator(".daily-edit-event").first.click()
        await f.get_by_role("button", name="关闭日程").click()
        await f.locator(".calendar-event-panel").wait_for(state="detached")
        f = await open_preview(p, "page.todos")
        await f.locator(".todos-add").click()
        await f.locator(".todo-panel input").first.fill("回归待办")
        await f.locator(".todo-panel").get_by_role("button", name="保存").click()
        await f.locator(".todo-panel").wait_for(state="detached")
        task = f.locator(".todo-row").filter(has_text="回归待办")
        await task.locator(".todo-check").click()
        await f.locator(".todos-filters button").nth(1).click()
        await task.wait_for()
        await p.emulate_media(reduced_motion="reduce")
        await task.locator(".todo-check").click()
        await f.locator(".todos-filters button").first.click()
        await task.wait_for()
        await p.emulate_media(reduced_motion="no-preference")
        f = await open_preview(p, "page.notices")
        await f.get_by_role("button", name="未读", exact=True).click()
        assert await f.locator(".notice-open").count() == 3
        await f.locator(".notice-open").first.click()
        await f.locator(".notice-summary-button").click()
        await f.locator(".notice-summary-text").wait_for()
        await f.get_by_role("button", name="返回通知列表").click()
        await f.get_by_role("button", name="一键已读").click()
        await f.get_by_role("button", name="确认已读").click()
        await f.locator(".notice-empty").wait_for()
        await f.locator(".notice-read-panel").wait_for(state="detached")
        f = await open_preview(p, "settings.llm")
        await f.locator("#llm-connectionTestPrompt-label").click()
        await p.wait_for_timeout(300)
        await f.locator("#llm-connectionTestPrompt-label").click()
        await p.wait_for_timeout(300)
        assert await f.locator("#llm-connectionTestPrompt-body").evaluate(
            "e=>e.offsetHeight===0"
        )
        await f.locator(".llm-panel .llm-actions [type=submit]").first.click()
        await f.get_by_text("配置已保存。", exact=True).wait_for()
        await f.get_by_role("button", name="测试连接", exact=True).first.click()
        await f.get_by_text("连接成功", exact=False).first.wait_for()
        f = await open_preview(p, "page.mail")
        await f.locator(".mail-row-open").first.click()
        await f.locator(".mailbox-reader").wait_for()
        await p.set_viewport_size({"width": 1200, "height": 820})
        await p.wait_for_timeout(350)
        for part in ["sidebar", "list-pane", "reader"]:
            assert await f.locator(".mailbox-" + part).is_visible(), part
        await p.close()
        print("Interactive checks passed", flush=True)

        async def sweep(worker):
            page = await new_page(1000)
            await page.emulate_media(reduced_motion="reduce")
            await page.goto(path + "#size=auto")
            await page.locator("iframe").wait_for()
            app = page.frames[1]
            await app.locator(".app-rail").wait_for()
            for s, scene in enumerate(scenes):
                if s % 4 != worker:
                    continue
                await page.set_viewport_size(
                    {"width": sizes[s % len(sizes)], "height": 880}
                )
                for index, route in enumerate(routes):
                    theme = "dark" if (index + s) % 2 else "light"
                    await page.evaluate(
                        """([r,s,t])=>{
                        document.querySelector('#route').value=r
                        document.querySelector('#state').value=s
                        document.querySelector('#theme').value=t
                        render()
                    }""",
                        [route, scene, theme],
                    )
                    await app.wait_for_function(
                        'expected=>window.name===expected && document.querySelector(".app-rail")',
                        arg=await page.locator("iframe").get_attribute("name"),
                    )
                    await page.wait_for_timeout(100)
                    info = await app.evaluate("""()=>{
                        const m=document.querySelector('.main-content')
                        return [m?.innerText.trim().length || 0,m?.scrollWidth-m?.clientWidth,document.documentElement.dataset.theme,
                            [...document.querySelectorAll('.main-content [role=alert]')].filter(n=>n.offsetHeight).map(n=>n.innerText.slice(0,50))]
                    }""")
                    if (
                        not info[0]
                        or info[1] > 2
                        or info[2] != theme
                        or (scene == "normal" and info[3])
                    ):
                        errors.append((route, scene, info))
                print(scene, "checked", flush=True)
            await page.close()

        if "--all" in sys.argv:
            await asyncio.gather(*(sweep(i) for i in range(4)))
        await browser.close()
        assert not errors, errors[:15]


asyncio.run(run())
