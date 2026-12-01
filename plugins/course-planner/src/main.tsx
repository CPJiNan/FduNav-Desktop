import {startPlugin} from '../../shared/start'
import {CoursePlannerPage} from './CoursePlannerPage'

void startPlugin((client,username) => {
    window.timetable = {
        courseBatch: () => client.call('timetable.courseBatch'),
        cached: () => client.call('timetable.cached'),
        get: options => client.call('timetable.get',options),
        setStartDate: date => client.call('timetable.setStartDate',date),
        openSyllabus: id => client.call('timetable.openSyllabus',id),
        openReplay: id => client.call('timetable.openReplay',id)
    }
    return <CoursePlannerPage username={username}/>
})
