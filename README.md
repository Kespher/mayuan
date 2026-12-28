# 马原题库

马克思主义基本原理选择题练习站。支持顺序与随机练习、单选与多选筛选、答题卡跳转、练习小结和错题重做。答题进度和错题保存在当前浏览器。

交互参考 [Kespher/xigai](https://github.com/Kespher/xigai)。单选在选择后判题，多选选完后提交。错题本中重做答对的题会从待复习列表移出。

## 题库

以《马原选择题题库（更新）.xlsx》的 456 道题为基础。27 组完全重复题各保留较早的题号。另有四组题干或选项措辞不同的重复题，分别保留第 152、167、345、357 题。网页可练习 649 道，其中单选 381 道、多选 268 道。旧题号可跳转到保留题，答题记录按对应的选项内容合并。

按期末复习参考范围分为直接覆盖 283 题、部分覆盖 132 题、未覆盖 234 题。

第 457–681 题是按本课程 13 个复习考点筛选的 225 道补充题。补充题标出考点、原件出处及答案依据。题面、答案和分区保存在 `scripts/review-questions.json`，随原表一起生成网页题库。

Excel 有 12 道题的答案涉及 E 选项。`scripts/verified-options.json` 记录了经题干和 A–D 逐项匹配后补回的 11 个选项。第 294 题的 E 项来自《25马原选择题库.pdf》第 181 页，其余补项来自《马原题库.json》和《马原期末全量清洗题库（2026-2027上·同学共用版）.json》。第 273 题的原表答案为 A、E，E 项原文待核实。网页暂将这道题作为单选，答案设为 A。

第 46 题 D 项的「认识事物是」订正为「认识事物时」。第 60 题 B 项开头的「实践与价值」订正为「真理与价值」，本题答案为 A、B、C、D。 [真理和价值的辩证关系](https://yz.chsi.com.cn/kyzx/politics/201312/20131210/678273766.html)

`scripts/answer-review.json` 按 Excel 行号记录 17 处答案修订和 13 道存疑题。网页在题干上方显示「AI复核后修改」或「存疑」，也标出原表缺失 E 选项的 12 道题及其补录情况。Excel 修订版仅更改指定的 F 列答案。

在项目根目录传入原表或答案修订版的路径，均可生成当前题库。

```powershell
python scripts/import_questions.py '../马原选择题题库（更新）.xlsx'
```

## 本地预览

在项目根目录启动静态服务器，然后打开 [localhost:8765](http://127.0.0.1:8765/)。

```powershell
python -m http.server 8765 --bind 127.0.0.1 --directory public
```

## Cloudflare Pages

发布目录为 `public`。使用 Git 集成时选择 `main` 分支，构建命令留空，输出目录填 `public`。已登录 Wrangler 且创建 Pages 项目后，也可以在项目根目录直接上传 `public`。 [Cloudflare Pages 部署文档](https://developers.cloudflare.com/pages/get-started/direct-upload/)

```powershell
npx wrangler pages deploy public --project-name PROJECT_NAME --branch main
```
