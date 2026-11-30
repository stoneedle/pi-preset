# 第三方来源与许可

本仓库的许可文件集中在根目录：`LICENSE` 适用于原创内容；本文件保存第三方来源、版权声明、适用范围和完整许可正文。第三方内容不因此改为本仓库的 MIT 许可。

拆出技能、扩展或素材单独分发时，也须携带其适用的版权声明和许可正文。依赖管理器下载的包遵循包内声明，不在这里重复收录。

## 来源与适用范围

| 范围 | 来源 | 许可 |
|---|---|---|
| `packages/inline-skill-completion/` | [CNife/pi-extensions](https://github.com/CNife/pi-extensions)，本地改造来自 [stoneedle fork](https://github.com/stoneedle/pi-extensions) | MIT |
| `packages/pi-subagents/` | [nicobailon/pi-subagents](https://github.com/nicobailon/pi-subagents)，基于 0.90.0（`f8248a7d0851df3dec8313764bd0be89d261003d`），包含本地工具发现、协作约定与使用入口改造 | MIT |
| `packages/pi-goal/` | [Michaelliv/pi-goal](https://github.com/Michaelliv/pi-goal)，基于 npm 0.1.7，包含本地续跑与 goal 起草改造 | MIT |
| `packages/pi-model-system-prompt/index.ts` | [pi-model-system-prompt 0.2.1](https://www.npmjs.com/package/pi-model-system-prompt/v/0.2.1)，仅发行包的运行时代码 | MIT |
| `model-system-prompt/gpt-6.2-sol.md` 中的 Codex 原文摘录（Rules for getting work done 四段、Final answer 披露段、Coding Style (d)） | [OpenAI Codex 模型模板（`6c0cee502d21`）](https://github.com/openai/codex/blob/6c0cee502d215e5df2dd9a303cf2e252229c9e12/codex-rs/models-manager/models.json) | Apache-2.0 |
| `packages/pi-web/` | [ygncode/pi-web](https://github.com/ygncode/pi-web)，包含本地改造 | MIT |
| `packages/pi-web/.pi/extensions/lib/title/` | [t0mj/pi-title-glyphs](https://github.com/t0mj/pi-title-glyphs)，作为 Pi Web 内部模块维护 | MIT |
| 下列 Matt Pocock 技能 | [mattpocock/skills](https://github.com/mattpocock/skills)，包含本地修改 | MIT |

Matt Pocock 技能的范围是：`skills/grilling/`、`skills/implement-spec/`、`skills/pr/`、`skills/prototype/`、`skills/research/`、`skills/wizard/`、`skills/writing-for-agents/`。

## MIT 版权声明与许可正文

以下版权声明分别适用于表中范围；每项声明与本节完整 MIT 正文共同构成对应内容的许可通知。

| 范围 | 保留的版权声明 |
|---|---|
| `packages/inline-skill-completion/` | Copyright (c) 2025 CNife |
| `packages/pi-subagents/` | Copyright (c) 2026 Nico Bailon |
| `packages/pi-goal/` | Copyright (c) 2026 Michael Livshits |
| `packages/pi-model-system-prompt/index.ts` | Copyright (c) 2026 jokerX |
| `packages/pi-web/`，除标题模块 | Copyright (c) 2026 Set Kyar Wa Lar (YGNCode) |
| `packages/pi-web/.pi/extensions/lib/title/` | Copyright (c) 2026 t0mj |
| 上列 Matt Pocock 技能 | Copyright (c) 2026 Matt Pocock |

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Apache-2.0 — OpenAI Codex

`model-system-prompt/gpt-6.2-sol.md` 中标明范围的英文指令段落原样摘自上游；其余为本地规则。摘录不包含 Plan Mode。

```text
OpenAI Codex
Copyright 2025 OpenAI
```

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1.  Definitions.

    "License" shall mean the terms and conditions for use, reproduction,
    and distribution as defined by Sections 1 through 9 of this document.

    "Licensor" shall mean the copyright owner or entity authorized by
    the copyright owner that is granting the License.

    "Legal Entity" shall mean the union of the acting entity and all
    other entities that control, are controlled by, or are under common
    control with that entity. For the purposes of this definition,
    "control" means (i) the power, direct or indirect, to cause the
    direction or management of such entity, whether by contract or
    otherwise, or (ii) ownership of fifty percent (50%) or more of the
    outstanding shares, or (iii) beneficial ownership of such entity.

    "You" (or "Your") shall mean an individual or Legal Entity
    exercising permissions granted by this License.

    "Source" form shall mean the preferred form for making modifications,
    including but not limited to software source code, documentation
    source, and configuration files.

    "Object" form shall mean any form resulting from mechanical
    transformation or translation of a Source form, including but
    not limited to compiled object code, generated documentation,
    and conversions to other media types.

    "Work" shall mean the work of authorship, whether in Source or
    Object form, made available under the License, as indicated by a
    copyright notice that is included in or attached to the work
    (an example is provided in the Appendix below).

    "Derivative Works" shall mean any work, whether in Source or Object
    form, that is based on (or derived from) the Work and for which the
    editorial revisions, annotations, elaborations, or other modifications
    represent, as a whole, an original work of authorship. For the purposes
    of this License, Derivative Works shall not include works that remain
    separable from, or merely link (or bind by name) to the interfaces of,
    the Work and Derivative Works thereof.

    "Contribution" shall mean any work of authorship, including
    the original version of the Work and any modifications or additions
    to that Work or Derivative Works thereof, that is intentionally
    submitted to Licensor for inclusion in the Work by the copyright owner
    or by an individual or Legal Entity authorized to submit on behalf of
    the copyright owner. For the purposes of this definition, "submitted"
    means any form of electronic, verbal, or written communication sent
    to the Licensor or its representatives, including but not limited to
    communication on electronic mailing lists, source code control systems,
    and issue tracking systems that are managed by, or on behalf of, the
    Licensor for the purpose of discussing and improving the Work, but
    excluding communication that is conspicuously marked or otherwise
    designated in writing by the copyright owner as "Not a Contribution."

    "Contributor" shall mean Licensor and any individual or Legal Entity
    on behalf of whom a Contribution has been received by Licensor and
    subsequently incorporated within the Work.

2.  Grant of Copyright License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    copyright license to reproduce, prepare Derivative Works of,
    publicly display, publicly perform, sublicense, and distribute the
    Work and such Derivative Works in Source or Object form.

3.  Grant of Patent License. Subject to the terms and conditions of
    this License, each Contributor hereby grants to You a perpetual,
    worldwide, non-exclusive, no-charge, royalty-free, irrevocable
    (except as stated in this section) patent license to make, have made,
    use, offer to sell, sell, import, and otherwise transfer the Work,
    where such license applies only to those patent claims licensable
    by such Contributor that are necessarily infringed by their
    Contribution(s) alone or by combination of their Contribution(s)
    with the Work to which such Contribution(s) was submitted. If You
    institute patent litigation against any entity (including a
    cross-claim or counterclaim in a lawsuit) alleging that the Work
    or a Contribution incorporated within the Work constitutes direct
    or contributory patent infringement, then any patent licenses
    granted to You under this License for that Work shall terminate
    as of the date such litigation is filed.

4.  Redistribution. You may reproduce and distribute copies of the
    Work or Derivative Works thereof in any medium, with or without
    modifications, and in Source or Object form, provided that You
    meet the following conditions:

    (a) You must give any other recipients of the Work or
    Derivative Works a copy of this License; and

    (b) You must cause any modified files to carry prominent notices
    stating that You changed the files; and

    (c) You must retain, in the Source form of any Derivative Works
    that You distribute, all copyright, patent, trademark, and
    attribution notices from the Source form of the Work,
    excluding those notices that do not pertain to any part of
    the Derivative Works; and

    (d) If the Work includes a "NOTICE" text file as part of its
    distribution, then any Derivative Works that You distribute must
    include a readable copy of the attribution notices contained
    within such NOTICE file, excluding those notices that do not
    pertain to any part of the Derivative Works, in at least one
    of the following places: within a NOTICE text file distributed
    as part of the Derivative Works; within the Source form or
    documentation, if provided along with the Derivative Works; or,
    within a display generated by the Derivative Works, if and
    wherever such third-party notices normally appear. The contents
    of the NOTICE file are for informational purposes only and
    do not modify the License. You may add Your own attribution
    notices within Derivative Works that You distribute, alongside
    or as an addendum to the NOTICE text from the Work, provided
    that such additional attribution notices cannot be construed
    as modifying the License.

    You may add Your own copyright statement to Your modifications and
    may provide additional or different license terms and conditions
    for use, reproduction, or distribution of Your modifications, or
    for any such Derivative Works as a whole, provided Your use,
    reproduction, and distribution of the Work otherwise complies with
    the conditions stated in this License.

5.  Submission of Contributions. Unless You explicitly state otherwise,
    any Contribution intentionally submitted for inclusion in the Work
    by You to the Licensor shall be under the terms and conditions of
    this License, without any additional terms or conditions.
    Notwithstanding the above, nothing herein shall supersede or modify
    the terms of any separate license agreement you may have executed
    with Licensor regarding such Contributions.

6.  Trademarks. This License does not grant permission to use the trade
    names, trademarks, service marks, or product names of the Licensor,
    except as required for reasonable and customary use in describing the
    origin of the Work and reproducing the content of the NOTICE file.

7.  Disclaimer of Warranty. Unless required by applicable law or
    agreed to in writing, Licensor provides the Work (and each
    Contributor provides its Contributions) on an "AS IS" BASIS,
    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
    implied, including, without limitation, any warranties or conditions
    of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
    PARTICULAR PURPOSE. You are solely responsible for determining the
    appropriateness of using or redistributing the Work and assume any
    risks associated with Your exercise of permissions under this License.

8.  Limitation of Liability. In no event and under no legal theory,
    whether in tort (including negligence), contract, or otherwise,
    unless required by applicable law (such as deliberate and grossly
    negligent acts) or agreed to in writing, shall any Contributor be
    liable to You for damages, including any direct, indirect, special,
    incidental, or consequential damages of any character arising as a
    result of this License or out of the use or inability to use the
    Work (including but not limited to damages for loss of goodwill,
    work stoppage, computer failure or malfunction, or any and all
    other commercial damages or losses), even if such Contributor
    has been advised of the possibility of such damages.

9.  Accepting Warranty or Additional Liability. While redistributing
    the Work or Derivative Works thereof, You may choose to offer,
    and charge a fee for, acceptance of support, warranty, indemnity,
    or other liability obligations and/or rights consistent with this
    License. However, in accepting such obligations, You may act only
    on Your own behalf and on Your sole responsibility, not on behalf
    of any other Contributor, and only if You agree to indemnify,
    defend, and hold each Contributor harmless for any liability
    incurred by, or claims asserted against, such Contributor by reason
    of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

Copyright 2025 OpenAI

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

## SIL Open Font License 1.1

```text
This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## Pi Web 草图编辑器与字体

`packages/pi-web/web/` 通过 npm 集成 [Excalidraw 0.18.1](https://github.com/excalidraw/excalidraw)（MIT，Copyright (c) 2020 Excalidraw）及 React / React DOM 18.3.1（MIT，Copyright (c) Meta Platforms, Inc. and affiliates.）。对应版权声明与本文件完整 MIT 正文共同适用；不在仓库复制库源码。

编辑器使用 npm 包所附 WOFF2 字体，构建时原样生成同源、内容哈希资源，不修改字体。以下声明取自字体 name table；除 Comic Shanns 使用 MIT 正文外，其余字体使用本文件已保存的完整 SIL Open Font License 1.1 正文。字体仍受自身许可约束，不因随 Pi Web 打包而改为 MIT。

| 字体 | 版权声明与许可 |
|---|---|
| Assistant | Copyright 2020 The Assistant Project Authors (https://github.com/hafontia/Assistant). Copyright 2010 The Source Sans Pro Authors (https://github.com/adobe-fonts/source-sans-pro), with Reserved Font Name 'Source'. Source is a trademark of Adobe Systems Incorporated in the United States and/or other countries. — OFL-1.1 |
| Cascadia Code | © 2020 Microsoft Corporation. All Rights Reserved. — OFL-1.1，另见 [Microsoft 原始许可](https://github.com/microsoft/cascadia-code/blob/main/LICENSE) |
| Comic Shanns | Copyright (c) 2018 Shannon Miwa; Copyright (c) 2023 Jesus Gonzalez; Copyright (c) 2023 Rodrigo Batista de Moraes; Copyright (c) 2024 Fini Jastrow; Copyright (c) 2024 Kyle Beechly — MIT |
| Excalifont | Copyright (c) 2024 by Excalidraw. All rights reserved. — OFL-1.1，见 [官方字体说明](https://plus.excalidraw.com/excalifont) |
| Lilita One | Copyright (c) 2011 Juan Montoreano (juan@remolacha.biz), with Reserved Font Names "Lilita One" — OFL-1.1 |
| Nunito | Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito) — OFL-1.1 |
| Virgil | Copyright (c) 2011 by Your Own Font Foundry. All rights reserved.；上游另注明 Copyright (c) 2021 - Present, Ellinor Rapp，Reserved Font Name: Virgil，见 [Virgil 许可](https://github.com/excalidraw/virgil/blob/main/LICENSE.md) — OFL-1.1 |
| Xiaolai | Copyright © 2020 LXGW — OFL-1.1，见 [原始字体项目](https://github.com/lxgw/kose-font) |

Excalidraw 包中的旧 Liberation Sans 1.05 是服务端导出的备用字体，本项目仅在浏览器中编辑并输出 PNG，不打包该字体。Helvetica 与 Emoji 使用操作系统字体，不分发字体文件。

## 外部依赖与本地集成

- `packages/pi-web/web/` 的图片预览依赖 [PhotoSwipe 5.4.4](https://github.com/dimsemenov/PhotoSwipe/tree/v5.4.4)：MIT，Copyright (c) 2014-2022 Dmitry Semenov, https://dimsemenov.com；通过 npm 安装，适用依赖内 `LICENSE` 及上文完整 MIT 正文，不复制源码。
- `pi-web-access`、`pi-compact-transcript`、`pi-goal`：MIT；本仓库仅提供安装来源，不复制这些包。
- `pi-codex-image-gen`：Apache-2.0；原包另有 NOTICE 和 OpenAI Codex 衍生文件声明，本仓库不复制该包。
- `@calesennett/pi-codex-fast`：未发现上游声明许可证，本仓库不收录该插件原版源码。自写快捷键位于 `extensions/codex-fast-shortcut.ts`，已安装版本的会话接口适配脚本位于 `packages/pi-web/scripts/enable-fast-state.mjs`。提供链接和集成代码不代表获得上游再分发授权。
