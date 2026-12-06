#!/usr/bin/env python3
"""tax.js / content.js 계산 검증 (quickjs)."""
import json
import os
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(ctx, name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        ctx.eval(f.read())


ctx = quickjs.Context()
ctx.eval("var window = {};")
load(ctx, "withholding.js")
load(ctx, "tax.js")
load(ctx, "content.js")

CALC = "JSON.stringify(window.TaxCore.calc(%s))"


def calc(**kw):
    return json.loads(ctx.eval(CALC % json.dumps(kw)))


def check(label, got, want, tol=0):
    ok = abs(got - want) <= tol
    print(("PASS " if ok else "FAIL ") + f"{label}: {got:,} (기대 {want:,})")
    if not ok:
        FAILED.append(label)


FAILED = []

# 1) 근로소득공제 (국세청 예시)
ctx.eval("window.TaxCore.earnedDeduction(50000000)")
check("근로소득공제 5,000만", ctx.eval("window.TaxCore.earnedDeduction(50000000)"), 12250000)
check("근로소득공제 3,380만", ctx.eval("window.TaxCore.earnedDeduction(33800000)"), 10320000)
check("근로소득공제 1억", ctx.eval("window.TaxCore.earnedDeduction(100000000)"), 14750000)
check("근로소득공제 한도", ctx.eval("window.TaxCore.earnedDeduction(500000000)"), 20000000)

# 2) 세율
check("산출세액 3,000만", ctx.eval("window.TaxCore.incomeTax(30000000)"), 3240000)
check("산출세액 1,400만", ctx.eval("window.TaxCore.incomeTax(14000000)"), 840000)
check("산출세액 1,400만+1", ctx.eval("window.TaxCore.incomeTax(14000001)"), 840000)

# 3) 총급여 1억 · 부양가족 0 — 공제 구성 검증
m = calc(gross=10000, dependents=0, children=0)
check("1억 단독 과세표준", m["taxable"], 76393700)
check("1억 단독 산출세액", m["grossTax"], 12574488)
check("1억 단독 근로소득세액공제", m["credits"]["earned"], 500000)

# 4) 카드 공제
ctx.eval("JSON.stringify(window.TaxCore.cardBreakdown(50000000,15000000,5000000,0,0))")
c = json.loads(ctx.eval("JSON.stringify(window.TaxCore.cardBreakdown(50000000,15000000,5000000,0,0))"))
check("카드공제 5천/신용1500·체크500", c["deduction"], 1875000)

# 5) 자녀·연금·월세
check("자녀세액공제 3명", ctx.eval("window.TaxCore.childCredit(3)"), 950000)
p = json.loads(ctx.eval("JSON.stringify(window.TaxCore.pensionPlan(50000000,3000000,6000000))"))
check("연금 공제대상", p["deductible"], 9000000)
check("연금 세액공제 15%", p["credit"], 1350000)
r = json.loads(ctx.eval("JSON.stringify(window.TaxCore.rentPlan(50000000,6000000))"))
check("월세 세액공제 17%", r["credit"], 1020000)
r2 = json.loads(ctx.eval("JSON.stringify(window.TaxCore.rentPlan(60000000,10800000))"))
check("월세 15%·한도 1,000만", r2["credit"], 1500000)
r3 = json.loads(ctx.eval("JSON.stringify(window.TaxCore.rentPlan(85000000,6000000))"))
check("월세 총급여 8,500만 대상 아님", r3["credit"], 0)

# 6) 중소기업 감면
m2 = calc(gross=4000, dependents=0, children=0, sme="youth")
check("중소기업 청년 감면 (90%, 200만 한도)", m2["sme"]["cut"], min(round(m2["grossTax"]*0.9), 2000000))
m3 = calc(gross=3000, dependents=0, children=0, sme="other")
check("중소기업 70% (산출 71.4만)", m3["sme"]["cut"], round(m3["grossTax"] * 0.7))

# 6-1) 간이세액표 (법령 예시: 월 3,500천원·가족 4명·8~20세 자녀 2명 → 3,510원)
m_tab = calc(gross=4200, dependents=3, children=2)
check("간이세액표 예시 (월 3,510 × 12)", m_tab["prepaidAuto"], 3510 * 12)
check("간이세액표 적용 여부", m_tab["prepaidFromTable"], True)
m_tab2 = calc(gross=5000, dependents=2, children=1)
print("   총급여 5,000·부양2·자녀1 기납부(표)", f"{m_tab2['prepaidAuto']:,}")

# 7) 기납부 입력 시 환급
m4 = calc(gross=5000, dependents=2, children=1, cardCredit=1500, cardDebit=500,
          rent=600, pension=300, prepaid=2500000)
check("기납부 250만 입력 → 결정세액 < 기납부", m4["finalTax"] < 2500000, True)
print("   총급여 5,000 / 결정", f"{m4['finalTax']:,}", "/ 환급", f"{m4['totalDiff']:,}")

# 7-1) 화면 표기 일치: 기납부·결정 세액이 소득세+지방소득세 합계이고 차액이 환급액과 같다
m_ui = calc(gross=5000, dependents=2, children=1, cardCredit=1500, cardDebit=500, rent=600, pension=300)
check("기납부 합계 = 소득세 + 지방소득세", m_ui["prepaidTotal"], m_ui["prepaid"] + m_ui["localPrepaid"])
check("결정 합계 = 소득세 + 지방소득세", m_ui["finalTotal"], m_ui["finalTax"] + m_ui["localFinal"])
check("기납부 합계 − 결정 합계 = 환급액", m_ui["prepaidTotal"] - m_ui["finalTotal"], m_ui["totalDiff"])
check("스크린샷 사례 환급액", m_ui["totalDiff"], 1429824)
print("   표기 검증 / 기납부 합계", f"{m_ui['prepaidTotal']:,}", "− 결정 합계", f"{m_ui['finalTotal']:,}", "=", f"{m_ui['totalDiff']:,}")

m_pay = calc(gross=7000, dependents=0, children=0, prepaid=500000)
check("추가 납부도 합계 일치", m_pay["prepaidTotal"] - m_pay["finalTotal"], m_pay["totalDiff"])
print("   추가 납부 사례", f"{m_pay['totalDiff']:,}")

# 8) 0원·고소득 경계
m5 = calc(gross=2000, dependents=0, children=0)
check("2,000만 단독 결정세액", m5["finalTax"], 145800)
m6 = calc(gross=10000, dependents=3, children=2, cardCredit=5000, cardDebit=2000, trad=0)
print("   1억·부양3·자녀2 결정", f"{m6['finalTax']:,}", "환급", f"{m6['totalDiff']:,}")

# 9) 유료 5장 문장에 NaN/undefined 없음
cards = json.loads(ctx.eval("JSON.stringify(window.TaxContent.cards(window.TaxCore.calc({gross:5600,dependents:2,children:1,cardCredit:1800,cardDebit:400,cardTrad:150,rent:720,pension:200,irp:100,sme:'none'})))"))
assert len(cards) == 5, "카드 5장이 아님"
for card in cards:
    blob = card["hook"] + card["body"]
    for bad in ("NaN", "undefined", "null원", "Infinity"):
        if bad in blob:
            print("FAIL 문장에", bad, ":", card["title"])
            FAILED.append(card["title"] + ":" + bad)
print("PASS 유료 5장 생성 (", ", ".join(c["title"] for c in cards), ")")

# 10) 국세청 1억 사례 재확인 — 산출세액
m7 = calc(gross=10000, dependents=0, children=0)
print("   1억: 근로소득공제", f"{m7['earned']:,}", "4대보험", f"{m7['social']['total']:,}",
      "과표", f"{m7['taxable']:,}", "산출", f"{m7['grossTax']:,}")

print()
if FAILED:
    print("실패:", FAILED)
    sys.exit(1)
print("전체 통과")
