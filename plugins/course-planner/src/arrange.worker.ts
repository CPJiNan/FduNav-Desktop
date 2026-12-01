import {arrangeCourses, type ArrangeInput} from './auto-arrange'

self.onmessage = (event: MessageEvent<{id: number; input: ArrangeInput}>) => {
    try {self.postMessage({id:event.data.id,result:arrangeCourses(event.data.input)})}
    catch {self.postMessage({id:event.data.id,error:'自动调课失败，请重新尝试。'})}
}
