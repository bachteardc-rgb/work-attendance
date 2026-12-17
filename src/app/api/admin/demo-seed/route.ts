import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const d = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export async function POST() {
  try {
    const session = await getServerSession(authOptions);
    const user = session?.user as any;
    if (!user || user.role !== "ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    // 1. 기본 직원 계정 확보 (기존 계정 유지 + 추가 가상 직원 2명)
    const staffDefs = [
      { email: "admin@example.com", name: "관리자 (김인사)", department: "인사팀", role: "ADMIN", annualTotal: 18, annualUsed: 6 },
      { email: "user@example.com", name: "홍길동 (개발자)", department: "개발팀", role: "USER", annualTotal: 15, annualUsed: 6.5 },
      { email: "lee@example.com", name: "이직원", department: "총무팀", role: "USER", annualTotal: 15, annualUsed: 4 },
      { email: "il@example.com", name: "일직원", department: "복지팀", role: "USER", annualTotal: 15, annualUsed: 1.5 },
      { email: "kim.welfare@example.com", name: "김복지", department: "복지팀", role: "USER", annualTotal: 16, annualUsed: 3 },
      { email: "park.biz@example.com", name: "박민수", department: "사업팀", role: "USER", annualTotal: 15, annualUsed: 2.5 },
    ];

    const usersByKey: Record<string, any> = {};
    for (const s of staffDefs) {
      let found = await prisma.user.findUnique({ where: { email: s.email } });
      if (!found) {
        // 이름으로도 기존 계정 탐색 (이직원, 일직원 등)
        found = await prisma.user.findFirst({ where: { name: s.name } });
      }
      if (!found) {
        found = await prisma.user.create({
          data: {
            email: s.email,
            name: s.name,
            department: s.department,
            role: s.role,
            baseSchedule: "09:00-18:00",
            annualLeaveTotal: s.annualTotal,
            annualLeaveUsed: s.annualUsed,
          },
        });
      }
      usersByKey[s.email] = found;
    }

    const admin = usersByKey["admin@example.com"];
    const hong = usersByKey["user@example.com"];
    const lee = usersByKey["lee@example.com"];
    const il = usersByKey["il@example.com"];
    const kim = usersByKey["kim.welfare@example.com"];
    const park = usersByKey["park.biz@example.com"];

    // 2. 2026년 휴가 쿼터 및 시간외근무 월 한도 보장
    const year = 2026;
    const quotaTemplates = [
      { userId: admin.id, annual: [18, 6], sick: [6, 0], official: [5, 1], family: [10, 0], comp: [3, 1], ot: 15 },
      { userId: hong.id, annual: [15, 6.5], sick: [6, 1], official: [3, 0], family: [10, 0], comp: [2, 0], ot: 15 },
      { userId: lee.id, annual: [15, 4], sick: [6, 0], official: [3, 1], family: [10, 1], comp: [2, 0], ot: 12 },
      { userId: il.id, annual: [15, 1.5], sick: [6, 0], official: [3, 0], family: [10, 0], comp: [2, 1], ot: 12 },
      { userId: kim.id, annual: [16, 3], sick: [6, 1], official: [3, 0], family: [10, 0], comp: [3, 0], ot: 15 },
      { userId: park.id, annual: [15, 2.5], sick: [6, 0], official: [3, 0], family: [10, 0], comp: [2, 0], ot: 10 },
    ];

    for (const qt of quotaTemplates) {
      const pairs: [string, number, number][] = [
        ["ANNUAL", qt.annual[0], qt.annual[1]],
        ["SICK", qt.sick[0], qt.sick[1]],
        ["OFFICIAL", qt.official[0], qt.official[1]],
        ["FAMILY_CARE", qt.family[0], qt.family[1]],
        ["COMPENSATORY", qt.comp[0], qt.comp[1]],
      ];
      for (const [leaveType, totalDays, usedDays] of pairs) {
        await prisma.leaveQuota.upsert({
          where: { userId_year_leaveType: { userId: qt.userId, year, leaveType } },
          update: { totalDays, usedDays },
          create: { userId: qt.userId, year, leaveType, totalDays, usedDays },
        });
      }
      await prisma.overtimeQuota.upsert({
        where: { userId_year: { userId: qt.userId, year } },
        update: { monthlyHours: qt.ot },
        create: { userId: qt.userId, year, monthlyHours: qt.ot },
      });
    }

    // 3. 2026년 12월 범위 기존 데이터만 초기화 (중복 방지, 이전 달 데이터 보존)
    const decStart = d("2026-12-01");
    const decEnd = d("2026-12-31");

    await prisma.leaveRequest.deleteMany({ where: { startDate: { gte: decStart, lte: decEnd } } });
    await prisma.overtimeRequest.deleteMany({ where: { date: { gte: decStart, lte: decEnd } } });
    await prisma.scheduleAdjustment.deleteMany({ where: { applyDate: { gte: decStart, lte: decEnd } } });
    await prisma.educationRequest.deleteMany({ where: { startDate: { gte: decStart, lte: decEnd } } });
    await prisma.businessTripRequest.deleteMany({ where: { startDate: { gte: decStart, lte: decEnd } } });

    // 4. 2026년 12월 휴가 신청 (연차/반차/병가/공가/가족돌봄/대체휴가 + 승인/대기/반려)
    await prisma.leaveRequest.createMany({
      data: [
        { userId: hong.id, type: "HALF_PM", startDate: d("2026-12-04"), endDate: d("2026-12-04"), daysUsed: 0.5, reason: "개인 용무(오후 반차)", status: "APPROVED" },
        { userId: lee.id, type: "FAMILY_CARE", startDate: d("2026-12-07"), endDate: d("2026-12-07"), daysUsed: 1.0, reason: "가족 병원 동행", status: "APPROVED" },
        { userId: admin.id, type: "OFFICIAL", startDate: d("2026-12-10"), endDate: d("2026-12-10"), daysUsed: 1.0, reason: "유관기관 공적 회의 참석", status: "APPROVED" },
        { userId: kim.id, type: "SICK", startDate: d("2026-12-14"), endDate: d("2026-12-14"), daysUsed: 1.0, reason: "감기 몸살 진료", status: "APPROVED" },
        { userId: admin.id, type: "COMPENSATORY", startDate: d("2026-12-18"), endDate: d("2026-12-18"), daysUsed: 1.0, reason: "주말 행사 근무 대체휴무", status: "APPROVED" },
        { userId: il.id, type: "HALF_AM", startDate: d("2026-12-21"), endDate: d("2026-12-21"), daysUsed: 0.5, reason: "은행 업무", status: "APPROVED" },
        { userId: park.id, type: "ANNUAL", startDate: d("2026-12-22"), endDate: d("2026-12-23"), daysUsed: 2.0, reason: "연말 가족 여행", status: "REJECTED" },
        { userId: admin.id, type: "HALF_AM", startDate: d("2026-12-24"), endDate: d("2026-12-24"), daysUsed: 0.5, reason: "가족 행사 준비", status: "PENDING" },
        { userId: hong.id, type: "ANNUAL", startDate: d("2026-12-28"), endDate: d("2026-12-29"), daysUsed: 2.0, reason: "연말 휴가", status: "PENDING" },
        { userId: kim.id, type: "ANNUAL", startDate: d("2026-12-30"), endDate: d("2026-12-31"), daysUsed: 2.0, reason: "연말 연차 소진", status: "APPROVED" },
      ],
    });

    // 5. 2026년 12월 시간외근무
    await prisma.overtimeRequest.createMany({
      data: [
        { userId: hong.id, date: d("2026-12-03"), startTime: "18:00", endTime: "21:00", totalHours: 3.0, description: "근태시스템 배포 점검", status: "APPROVED" },
        { userId: admin.id, date: d("2026-12-08"), startTime: "18:00", endTime: "20:30", totalHours: 2.5, description: "연말 성과평가보고서 정리", status: "APPROVED" },
        { userId: lee.id, date: d("2026-12-09"), startTime: "18:00", endTime: "20:00", totalHours: 2.0, description: "결산 증빙 서류 검토", status: "APPROVED" },
        { userId: hong.id, date: d("2026-12-11"), startTime: "18:00", endTime: "20:30", totalHours: 2.5, description: "데이터 백업 및 보안 점검", status: "APPROVED" },
        { userId: kim.id, date: d("2026-12-14"), startTime: "18:00", endTime: "21:30", totalHours: 3.5, description: "송년 행사 준비", status: "APPROVED" },
        { userId: admin.id, date: d("2026-12-15"), startTime: "18:00", endTime: "20:00", totalHours: 2.0, description: "이사회 보고 자료 준비", status: "APPROVED" },
        { userId: il.id, date: d("2026-12-17"), startTime: "18:00", endTime: "20:00", totalHours: 2.0, description: "프로그램 만족도 집계", status: "PENDING" },
        { userId: park.id, date: d("2026-12-22"), startTime: "18:00", endTime: "20:30", totalHours: 2.5, description: "신규 공모사업 제안서 작성", status: "APPROVED" },
      ],
    });

    // 6. 2026년 12월 근무시간 조정 (시간대별 근무 현황 다양화)
    await prisma.scheduleAdjustment.createMany({
      data: [
        { userId: hong.id, applyDate: d("2026-12-01"), originalTime: "09:00 - 18:00", requestedTime: "08:30 - 17:30", reason: "오전 집중 근무 및 육아 등원", status: "APPROVED" },
        { userId: lee.id, applyDate: d("2026-12-02"), originalTime: "09:00 - 18:00", requestedTime: "10:00 - 19:00", reason: "야간 시설 점검 대응", status: "APPROVED" },
        { userId: kim.id, applyDate: d("2026-12-07"), originalTime: "09:00 - 18:00", requestedTime: "08:30 - 17:30", reason: "아침 프로그램 개방 준비", status: "APPROVED" },
        { userId: park.id, applyDate: d("2026-12-10"), originalTime: "09:00 - 18:00", requestedTime: "09:30 - 18:30", reason: "외부 미팅 일정 맞춤", status: "APPROVED" },
        { userId: il.id, applyDate: d("2026-12-23"), originalTime: "09:00 - 18:00", requestedTime: "10:00 - 19:00", reason: "연말 야간 행사 지원", status: "PENDING" },
      ],
    });

    // 7. 2026년 12월 교육 신청 (+ 결과 보고)
    await prisma.educationRequest.createMany({
      data: [
        {
          userId: kim.id,
          title: "사회복지 AI 실무 활용 과정",
          institution: "서울특별시사회복지사협회",
          startDate: d("2026-12-02"),
          endDate: d("2026-12-03"),
          cost: 50000,
          purpose: "실무 자동화 및 윤리 기준 학습",
          status: "APPROVED",
          resultContent: "프롬프트 작성법과 개인정보 비식별화 원칙을 이수하고 팀 내 공유 완료.",
          resultSubmittedAt: d("2026-12-04"),
        },
        {
          userId: admin.id,
          title: "노인복지시설 개인정보보호 심화 교육",
          institution: "한국보건복지인재원",
          startDate: d("2026-12-09"),
          endDate: d("2026-12-09"),
          cost: 0,
          purpose: "기관 개인정보 관리체계 점검",
          status: "APPROVED",
          resultContent: "민감정보 처리방침 및 수탁기관 점검표 최신화 반영.",
          resultSubmittedAt: d("2026-12-10"),
        },
        {
          userId: hong.id,
          title: "Next.js & 클라우드 보안 아키텍처",
          institution: "패스트캠퍼스",
          startDate: d("2026-12-16"),
          endDate: d("2026-12-16"),
          cost: 120000,
          purpose: "사내 웹앱 보안 강화",
          status: "APPROVED",
        },
        {
          userId: il.id,
          title: "고령친화 디지털 역량강화 강사 양성",
          institution: "강남구 평생학습관",
          startDate: d("2026-12-28"),
          endDate: d("2026-12-29"),
          cost: 30000,
          purpose: "2027년 어르신 스마트폰 교실 준비",
          status: "PENDING",
        },
      ],
    });

    // 8. 2026년 12월 출장 신청 (+ 결과 보고)
    await prisma.businessTripRequest.createMany({
      data: [
        {
          userId: lee.id,
          destination: "서울시청 및 강남구청",
          purpose: "2026년 보조금 정산 사전 협의",
          startDate: d("2026-12-04"),
          endDate: d("2026-12-04"),
          companions: "박민수",
          cost: 15000,
          status: "APPROVED",
          resultContent: "집행잔액 반납 서류 기준 확인 및 일정 확정 완료.",
          resultSubmittedAt: d("2026-12-05"),
        },
        {
          userId: hong.id,
          destination: "판교 IT 벤치마킹 센터",
          purpose: "스마트복지관 협업 솔루션 미팅",
          startDate: d("2026-12-11"),
          endDate: d("2026-12-12"),
          companions: "단독",
          cost: 85000,
          status: "APPROVED",
          resultContent: "API 연동 방식 및 보안 요건 검토 완료.",
          resultSubmittedAt: d("2026-12-13"),
        },
        {
          userId: admin.id,
          destination: "수원 노인복지관 우수사례 벤치마킹",
          purpose: "2027년 신규 사업 기획 참고",
          startDate: d("2026-12-17"),
          endDate: d("2026-12-17"),
          companions: "김복지",
          cost: 40000,
          status: "APPROVED",
        },
        {
          userId: park.id,
          destination: "대전 한국사회보장정보원",
          purpose: "연말 시스템 운영 간담회",
          startDate: d("2026-12-23"),
          endDate: d("2026-12-24"),
          companions: "단독",
          cost: 110000,
          status: "PENDING",
        },
      ],
    });

    return NextResponse.json({ ok: true, message: "2026년 12월 샘플 데이터 30여 건을 반영했습니다." });
  } catch (error: any) {
    console.error("[POST /api/admin/demo-seed] 에러:", error);
    return NextResponse.json({ error: error?.message || "샘플 데이터 생성 중 오류가 발생했습니다." }, { status: 500 });
  }
}
