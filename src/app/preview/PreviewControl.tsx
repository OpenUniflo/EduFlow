import { useNavigate } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/shared/ui/Button";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";
import { ModalDialog } from "@/shared/ui/ModalDialog";

export const classroomKey="eduflow:sample-classroom:v2";

export function PreviewControl() {
  const [open,show]=useState(false);
  const navigate=useNavigate();
  const draft=open && applicationServices.courseRepository.listCourseRuntimes()
    .find(({course})=>course.courseType==="personal" && course.lifecycle==="draft");
  return <>
    <button type="button" className="ef-demo-toggle" aria-label="示例数据与重置选项" aria-haspopup="dialog"
      onClick={()=>show(true)}>
      <PreviewBadge label="示例" description="预览 · 示例数据"/>
    </button>
    {open && createPortal(<ModalDialog className="ef-demo-dialog" aria-labelledby="ef-demo-title" onDismiss={()=>show(false)}>
      <h2 id="ef-demo-title">预览 · 示例数据</h2>
      <p>请在这个标签页内退出并切换师生账号。教师发布后，学生可从地图进入班级课程。提交后，教师可在「教学」中批阅。</p>
      <p>本页使用真实账号登录。示例班级由本标签页的账号共用，关闭标签页后清除。请勿输入私人信息。</p>
      {draft && <Button onClick={()=>{show(false);navigate("/courses/"+encodeURIComponent(draft.course.id));}}>
        查看个人课草稿
      </Button>}
      <p>重置会清除本次演示的课程改动、作答和批阅记录。登录状态和真实课程不受影响。</p>
      <div>
        <Button onClick={()=>{sessionStorage.removeItem(classroomKey);window.location.replace("/");}}>重置示例课程</Button>
        <Button variant="primary" onClick={()=>show(false)}>继续预览</Button>
      </div>
    </ModalDialog>,document.body)}
  </>;
}
